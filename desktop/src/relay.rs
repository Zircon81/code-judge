use super::{check, discover, Pair};
use std::{
    net::Ipv4Addr,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{oneshot, Mutex, Semaphore},
    time::timeout,
};

struct Destination {
    pair: Pair,
    saved: PathBuf,
    retry_at: Instant,
}

async fn dial(ip: Ipv4Addr) -> Option<TcpStream> {
    timeout(Duration::from_secs(2), TcpStream::connect((ip, 443)))
        .await
        .ok()?
        .ok()
}

async fn upstream(target: &Mutex<Destination>) -> Option<TcpStream> {
    let previous = target.lock().await.pair.ip;
    if !previous.is_unspecified() {
        if let Some(stream) = dial(previous).await {
            return Some(stream);
        }
    }
    let mut state = target.lock().await;
    if state.pair.ip != previous {
        return dial(state.pair.ip).await;
    }
    if state.retry_at > Instant::now() {
        return None;
    }
    let id = state.pair.id.clone();
    let next = tauri::async_runtime::spawn_blocking(move || {
        if !previous.is_unspecified() && check(previous, &id) {
            Some(previous)
        } else {
            discover(&id)
        }
    })
    .await
    .ok()
    .flatten();
    state.retry_at = Instant::now() + Duration::from_secs(3);
    let ip = next?;
    let stream = dial(ip).await?;
    if state.pair.ip != ip {
        state.pair.ip = ip;
        if let Ok(data) = serde_json::to_vec(&state.pair) {
            let _ = std::fs::write(&state.saved, data);
        }
    }
    Some(stream)
}

// Preserve the HTTPS origin and forward the encrypted stream without terminating TLS.
pub async fn start(pair: Pair, saved: PathBuf) -> std::io::Result<(u16, oneshot::Sender<()>)> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let port = listener.local_addr()?.port();
    let (stop, mut stopped) = oneshot::channel();
    let target = Arc::new(Mutex::new(Destination {
        pair,
        saved,
        retry_at: Instant::now(),
    }));
    let slots = Arc::new(Semaphore::new(96));
    tauri::async_runtime::spawn(async move {
        let mut connections = tokio::task::JoinSet::new();
        loop {
            tokio::select! {
                _=&mut stopped=>break,
                _=connections.join_next(),if !connections.is_empty()=>{},
                accepted=listener.accept()=>{
                    let Ok((mut client,_))=accepted else {break};
                    let Ok(slot)=slots.clone().try_acquire_owned() else {continue};
                    let target=target.clone();
                    connections.spawn(async move{
                        let _slot=slot;
                        if let Some(mut server)=upstream(&target).await{
                            let _=tokio::io::copy_bidirectional(&mut client,&mut server).await;
                        }
                    });
                }
            }
        }
    });
    Ok((port, stop))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires local HTTPS and multicast"]
    fn recover_missing_address() {
        let mut pair = crate::local().expect("project server");
        pair.ip = Ipv4Addr::UNSPECIFIED;
        let path = std::env::temp_dir().join(format!("judge-recovery-{}.json", std::process::id()));
        let target = Mutex::new(Destination {
            pair,
            saved: path.clone(),
            retry_at: Instant::now(),
        });
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let stream = runtime
            .block_on(upstream(&target))
            .expect("recovered connection");
        let saved: Pair = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(stream.peer_addr().unwrap().ip(), saved.ip);
        assert!(check(saved.ip, &saved.id));
        println!("Recovered and persisted {}", saved.ip);
        std::fs::remove_file(path).unwrap();
    }
}

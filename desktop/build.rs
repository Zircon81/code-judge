fn main() {
    std::fs::create_dir_all("ui/vendor").unwrap();
    for file in ["qrcode.js", "dist/jsQR.js", "LICENSE"] {
        let path = format!("../public/js/qr/{file}");
        println!("cargo:rerun-if-changed={path}");
        let name = std::path::Path::new(file).file_name().unwrap();
        std::fs::copy(path, std::path::Path::new("ui/vendor").join(name)).unwrap();
    }
    // 构建前同步三端内置的离线工作台（含 desktop/ui/offline）。
    let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let script = manifest.join("../tools/build-client-bundles.mjs");
    println!("cargo:rerun-if-changed={}", script.display());
    for file in [
        "../public/offline.html",
        "../public/css/pwa.css",
        "../public/js/offline-boot.js",
        "../public/js/offline-vault.js",
        "../public/js/offline-workspace.js",
        "../public/js/offline-study.js",
        "../public/js/offline-data.js",
        "../public/js/offline-store.js",
        "../public/js/offline-cards.js",
        "../public/js/offline-sync.js",
        "../public/js/pwa-network.js",
    ] {
        println!("cargo:rerun-if-changed={}", manifest.join(file).display());
    }
    let status = std::process::Command::new("node")
        .arg(&script)
        .status()
        .expect("需要 Node.js 运行 tools/build-client-bundles.mjs 生成内置离线资源");
    assert!(status.success(), "生成内置离线工作台失败");

    // 将部署方 CA 证书内置到桌面客户端（若当前目录尚未生成则写入占位，运行时给出明确提示）。
    let ca = manifest.join("../data/certs/ca.cer");
    println!("cargo:rerun-if-changed={}", ca.display());
    let ca_out = manifest.join("ui/judge_ca.cer");
    if ca.is_file() {
        std::fs::copy(&ca, &ca_out).expect("复制 CA 证书到内置资源失败");
    } else {
        std::fs::write(&ca_out, b"").expect("写入 CA 占位文件失败");
    }

    // 将发布者代码签名公钥证书内置到客户端（用于导出/本机信任发布者）；缺失时写入占位。
    let publisher = manifest.join("certs/CodeJudge-Publisher.cer");
    println!("cargo:rerun-if-changed={}", publisher.display());
    let publisher_out = manifest.join("ui/publisher.cer");
    if publisher.is_file() {
        std::fs::copy(&publisher, &publisher_out).expect("复制发布者证书到内置资源失败");
    } else {
        std::fs::write(&publisher_out, b"").expect("写入发布者证书占位文件失败");
    }

    tauri_build::build()
}

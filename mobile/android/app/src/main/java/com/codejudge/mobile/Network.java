package com.codejudge.mobile;

import android.content.Context;
import android.net.wifi.WifiManager;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.util.Arrays;
import java.util.concurrent.*;
import javax.net.ssl.*;

final class Network implements AutoCloseable {
    static final String HOST = "code-judge.com";
    static final String URL = "https://" + HOST + "/";
    private final Context context;
    private final SSLContext tls;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Semaphore slots = new Semaphore(48);
    private volatile ServerSocket listener;
    private volatile String address;
    private volatile String identity;
    private volatile boolean closed;
    private long nextDiscovery;

    Network(Context context) throws Exception {
        this.context = context.getApplicationContext();
        KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
        store.load(null);
        try (InputStream ca = context.getResources().openRawResource(R.raw.judge_ca)) {
            store.setCertificateEntry("judge", CertificateFactory.getInstance("X.509").generateCertificate(ca));
        }
        TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        factory.init(store);
        tls = SSLContext.getInstance("TLS");
        tls.init(null, factory.getTrustManagers(), null);
    }

    static boolean privateIp(String ip) {
        if (!ip.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return false;
        try {
            InetAddress addr = InetAddress.getByName(ip);
            return addr.isSiteLocalAddress() && addr.getHostAddress().equals(ip);
        } catch (Exception e) { return false; }
    }

    private Socket dial(String ip) throws IOException {
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(ip, 443), 2200);
            return socket;
        } catch (IOException e) { socket.close(); throw e; }
    }

    private boolean verify(String ip, String id) {
        if (!privateIp(ip)) return false;
        try (Socket socket = dial(ip);
             SSLSocket secure = (SSLSocket) tls.getSocketFactory().createSocket(socket, HOST, 443, true)) {
            secure.setSoTimeout(3500);
            SSLParameters params = secure.getSSLParameters();
            params.setEndpointIdentificationAlgorithm("HTTPS");
            secure.setSSLParameters(params);
            secure.startHandshake();
            String request = "GET /api/pwa-network HTTP/1.0\r\nHost: " + HOST + "\r\nConnection: close\r\n\r\n";
            secure.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
            InputStream in = secure.getInputStream();
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] buffer = new byte[2048];
            int count;
            while ((count = in.read(buffer)) != -1) {
                if (data.size() + count > 32768) return false;
                data.write(buffer, 0, count);
            }
            String text = data.toString("UTF-8");
            int split = text.indexOf("\r\n\r\n");
            if (split < 0 || !text.matches("(?s)HTTP/1\\.[01] 200 .*")) return false;
            JSONObject response = new JSONObject(text.substring(split + 4));
            return id.equals(response.optString("id")) && URL.equals(response.optString("stableUrl"));
        } catch (Exception e) { return false; }
    }

    private String discover(String id) {
        WifiManager wifi = (WifiManager) context.getSystemService(Context.WIFI_SERVICE);
        WifiManager.MulticastLock lock = wifi.createMulticastLock("CodeJudge");
        try (DatagramSocket socket = new DatagramSocket()) {
            lock.acquire();
            socket.setSoTimeout(1200);
            ByteArrayOutputStream query = new ByteArrayOutputStream();
            query.write(new byte[]{0,1,0,0,0,1,0,0,0,0,0,0});
            for (String label : new String[]{"code-judge-" + id.substring(0,12), "local"}) {
                query.write(label.length());
                query.write(label.getBytes(StandardCharsets.US_ASCII));
            }
            query.write(new byte[]{0,0,1,0,1});
            byte[] bytes = query.toByteArray();
            socket.send(new DatagramPacket(bytes, bytes.length, InetAddress.getByName("224.0.0.251"),5353));
            long deadline = System.currentTimeMillis()+2000;
            while (System.currentTimeMillis() < deadline) {
                DatagramPacket reply = new DatagramPacket(new byte[1500],1500);
                socket.receive(reply);
                byte[] packet = reply.getData();
                if (reply.getLength() < bytes.length || packet[0]!=0 || packet[1]!=1 ||
                    !Arrays.equals(Arrays.copyOfRange(packet,12,bytes.length),Arrays.copyOfRange(bytes,12,bytes.length))) continue;
                String ip = reply.getAddress().getHostAddress();
                if (verify(ip,id)) return ip;
            }
        } catch (Exception ignored) {
        } finally { if (lock.isHeld()) lock.release(); }
        return null;
    }

    synchronized String connect(String id, String preferred) throws IOException {
        if (!id.matches("[a-f0-9]{24}")) throw new IOException(context.getString(R.string.err_bad_id));
        String ip = verify(preferred,id) ? preferred : discover(id);
        if (ip == null) throw new IOException(context.getString(R.string.err_unverified));
        if (closed) throw new IOException(context.getString(R.string.err_client_closed));
        address = ip;
        identity = id;
        context.getSharedPreferences("pair",0).edit().putString("id",id).putString("ip",ip).apply();
        return ip;
    }

    int open() throws IOException {
        listener = new ServerSocket(0,32,InetAddress.getByName("127.0.0.1"));
        pool.execute(() -> {
            while (!closed) {
                try {
                    Socket client = listener.accept();
                    if (!slots.tryAcquire()) {client.close(); continue;}
                    pool.execute(() -> {
                        try (Socket local = client) { forward(local); }
                        catch (IOException ignored) { }
                        finally { slots.release(); }
                    });
                } catch (IOException e) { break; }
            }
        });
        return listener.getLocalPort();
    }

    private void forward(Socket local) throws IOException {
        local.setSoTimeout(5000);
        InputStream in = local.getInputStream();
        ByteArrayOutputStream header = new ByteArrayOutputStream();
        int end = 0;
        while (header.size() < 8192 && end != 0x0d0a0d0a) {
            int b = in.read();
            if (b < 0) return;
            header.write(b);
            end = (end << 8) | b;
        }
        String request = header.toString("US-ASCII");
        if (end != 0x0d0a0d0a || !request.startsWith("CONNECT " + HOST + ":443 HTTP/1.")) return;
        String previous = address;
        Socket server;
        try { server = dial(previous); }
        catch (IOException e) {
            synchronized (this) {
                if (previous.equals(address)) {
                    if (System.currentTimeMillis() < nextDiscovery) throw e;
                    nextDiscovery = System.currentTimeMillis() + 3000;
                    connect(identity, previous);
                }
                server = dial(address);
            }
        }
        try (Socket remote = server) {
            local.setSoTimeout(0);
            local.getOutputStream().write("HTTP/1.1 200 Connection Established\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            pool.execute(() -> transfer(remote, local));
            transfer(local, remote);
        }
    }

    private void transfer(Socket source, Socket dest) {
        try {
            InputStream input = source.getInputStream();
            OutputStream output = dest.getOutputStream();
            byte[] bytes = new byte[16384];
            int n;
            while ((n = input.read(bytes)) >= 0) output.write(bytes,0,n);
            dest.shutdownOutput();
        } catch (IOException ignored) { }
    }

    public void close() {
        closed = true;
        try { if (listener != null) listener.close(); } catch (IOException ignored) { }
        pool.shutdownNow();
    }
}

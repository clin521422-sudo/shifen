package com.shifen.exam;

import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import fi.iki.elonen.NanoHTTPD;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * 局域网 PK 主机用的最小 HTTP 服务（NanoHTTPD）。
 *
 * 为什么是「请求转给 JS」：PK 的房间状态机、题库、判分都在前端 TypeScript 里；原生只负责
 * 监听 0.0.0.0 的随机端口，把每个 HTTP 请求通过 Capacitor 事件交给 JS，JS 处理完调用
 * respond() 写回。这样宿主是 Android 手机，也能复用同一份 PK 逻辑，不需要电脑或云服务。
 *
 * 仅在前台 App 内运行（没有前台服务/通知），主机保持 App 打开即可；App 销毁时 server 自动停止。
 * 没有鉴权，仅用于同一局域网里的同学间娱乐 PK；不要在不可信网络里使用。
 */
@CapacitorPlugin(name = "LanHttpServer")
public class LanHttpServerPlugin extends Plugin {
    private static final String TAG = "LanHttpServer";
    private static final int MAX_BODY_BYTES = 1024 * 1024;
    private static final long RESPONSE_TIMEOUT_SECONDS = 20;

    private static final class PendingResponse {
        final int status;
        final Map<String, String> headers;
        final String bodyText;
        final String bodyBase64;

        PendingResponse(int status, Map<String, String> headers, String bodyText, String bodyBase64) {
            this.status = status;
            this.headers = headers;
            this.bodyText = bodyText;
            this.bodyBase64 = bodyBase64;
        }
    }

    private static final class Pending {
        final CompletableFuture<PendingResponse> future = new CompletableFuture<>();
    }

    private static final class SimpleStatus implements NanoHTTPD.Response.IStatus {
        private final int code;

        SimpleStatus(int code) {
            this.code = code;
        }

        @Override
        public String getDescription() {
            // NanoHTTPD 用 getDescription() 组成状态行 "HTTP/1.1 <description>"，所以这里必须
            // 包含状态码和 reason phrase（例如 "200 OK"），只写 "OK" 会产生 "HTTP/1.1 OK"。
            switch (code) {
                case 200: return "200 OK";
                case 201: return "201 Created";
                case 202: return "202 Accepted";
                case 204: return "204 No Content";
                case 301: return "301 Moved Permanently";
                case 302: return "302 Found";
                case 304: return "304 Not Modified";
                case 400: return "400 Bad Request";
                case 401: return "401 Unauthorized";
                case 403: return "403 Forbidden";
                case 404: return "404 Not Found";
                case 405: return "405 Method Not Allowed";
                case 408: return "408 Request Timeout";
                case 409: return "409 Conflict";
                case 413: return "413 Payload Too Large";
                case 429: return "429 Too Many Requests";
                case 500: return "500 Internal Server Error";
                case 501: return "501 Not Implemented";
                case 502: return "502 Bad Gateway";
                case 503: return "503 Service Unavailable";
                case 504: return "504 Gateway Timeout";
                default: return code + " OK";
            }
        }

        @Override
        public int getRequestStatus() {
            return code;
        }
    }

    private volatile Server server;
    private volatile int port = 0;
    private final Map<String, Pending> pending = new ConcurrentHashMap<>();

    @PluginMethod
    public void start(PluginCall call) {
        Server existing = server;
        if (existing != null && existing.isAlive()) {
            call.resolve(buildStartResult());
            return;
        }
        try {
            Server srv = new Server();
            srv.start(NanoHTTPD.SOCKET_READ_TIMEOUT, false);
            server = srv;
            port = srv.getListeningPort();
            Log.i(TAG, "LAN server started on port " + port);
            call.resolve(buildStartResult());
        } catch (Exception e) {
            Log.e(TAG, "Unable to start LAN server", e);
            call.reject("无法启动局域网服务：" + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        final Server srv = detachServer();
        for (Map.Entry<String, Pending> e : pending.entrySet()) {
            e.getValue().future.complete(
                new PendingResponse(503, Collections.singletonMap("content-type", "application/json; charset=utf-8"),
                    "{\"ok\":false,\"error\":\"server stopping\"}", null));
        }
        pending.clear();
        new Thread(() -> {
            try {
                if (srv != null) srv.stop();
            } catch (Throwable ignored) {
                // ignore
            }
            call.resolve();
        }, "LanHttpServer-stop").start();
    }

    @PluginMethod
    public void respond(PluginCall call) {
        String requestId = call.getString("requestId");
        if (requestId == null || requestId.isEmpty()) {
            call.reject("requestId is required");
            return;
        }
        Pending p = pending.remove(requestId);
        if (p == null) {
            // 请求可能已超时/停止；忽略即可
            call.resolve();
            return;
        }
        int status = call.getInt("status", 200);
        Map<String, String> headers = new HashMap<>();
        JSObject headersObj = call.getObject("headers");
        if (headersObj != null) {
            java.util.Iterator<String> it = headersObj.keys();
            while (it.hasNext()) {
                String key = it.next();
                headers.put(key, headersObj.optString(key, ""));
            }
        }
        String bodyText = call.getString("bodyText");
        String bodyBase64 = call.getString("bodyBase64");
        if (bodyText == null && bodyBase64 == null) bodyText = "";
        p.future.complete(new PendingResponse(status, headers, bodyText, bodyBase64));
        call.resolve();
    }

    private Server detachServer() {
        Server srv = server;
        server = null;
        port = 0;
        return srv;
    }

    @Override
    protected void handleOnDestroy() {
        final Server srv = detachServer();
        for (Pending p : pending.values()) p.future.complete(null);
        pending.clear();
        new Thread(() -> {
            try {
                if (srv != null) srv.stop();
            } catch (Throwable ignored) {
                // ignore
            }
        }, "LanHttpServer-destroy").start();
        super.handleOnDestroy();
    }

    private class Server extends NanoHTTPD {
        Server() throws IOException {
            // 端口 0：让系统分配一个空闲端口；地址为通配地址，局域网内可访问
            super(0);
        }

        @Override
        protected boolean useGzipWhenAccepted(Response r) {
            // NanoHTTPD 的 HTTPSession 在发送前会再次调用此钩子决定是否 gzip；仅在 buildResponse 里
            // setGzipEncoding(false) 会被覆盖。关闭后 204 预检响应不再带 Content-Encoding: gzip。
            return false;
        }

        @Override
        public Response serve(IHTTPSession session) {
            try {
                return handle(session);
            } catch (Throwable t) {
                Log.e(TAG, "LAN request failed", t);
                return newFixedLengthResponse(new SimpleStatus(500), "application/json; charset=utf-8",
                    "{\"ok\":false,\"error\":\"internal error\"}");
            }
        }

        private Response handle(IHTTPSession session) throws IOException {
            Map<String, String> headers = session.getHeaders();
            String transferEncoding = headers.get("transfer-encoding");
            if (transferEncoding != null && transferEncoding.toLowerCase(Locale.ROOT).contains("chunked")) {
                return jsonError(501, "chunked transfer encoding is not supported");
            }
            long contentLength = 0;
            String cl = headers.get("content-length");
            if (cl != null) {
                try {
                    contentLength = Long.parseLong(cl.trim());
                } catch (NumberFormatException e) {
                    return jsonError(400, "invalid content-length");
                }
            }
            if (contentLength < 0) return jsonError(400, "invalid content-length");
            if (contentLength > MAX_BODY_BYTES) return jsonError(413, "request body too large");

            String contentType = headers.get("content-type");
            if (contentType == null) contentType = "";
            String bodyText = null;
            String bodyBase64 = null;
            if (contentLength > 0) {
                byte[] bytes = readFully(session.getInputStream(), (int) contentLength);
                if (isTextContentType(contentType)) {
                    bodyText = new String(bytes, StandardCharsets.UTF_8);
                } else {
                    bodyBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
                }
            }

            String requestId = UUID.randomUUID().toString();
            Pending p = new Pending();
            pending.put(requestId, p);

            JSObject event = new JSObject();
            event.put("requestId", requestId);
            event.put("method", session.getMethod().name());
            event.put("path", session.getUri());
            event.put("query", toJSObject(session.getParameters()));
            event.put("headers", toStringJSObject(headers));
            String remote = headers.get("remote-addr");
            if (remote != null) event.put("clientIp", remote);
            if (bodyText != null) event.put("bodyText", bodyText);
            if (bodyBase64 != null) event.put("bodyBase64", bodyBase64);

            try {
                notifyListeners("request", event);
                PendingResponse resp = p.future.get(RESPONSE_TIMEOUT_SECONDS, TimeUnit.SECONDS);
                if (resp == null) return jsonError(503, "server shutting down");
                return buildResponse(resp, session.getMethod() == Method.HEAD);
            } catch (TimeoutException e) {
                return jsonError(504, "js handler did not respond in time");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return jsonError(503, "interrupted");
            } catch (Exception e) {
                return jsonError(500, "js handler failed");
            } finally {
                pending.remove(requestId);
            }
        }

        private Response buildResponse(PendingResponse resp, boolean isHead) {
            String contentType = null;
            Map<String, String> otherHeaders = new HashMap<>();
            for (Map.Entry<String, String> e : resp.headers.entrySet()) {
                if (e.getKey().equalsIgnoreCase("content-type")) {
                    contentType = e.getValue();
                } else {
                    otherHeaders.put(e.getKey(), e.getValue());
                }
            }
            if (contentType == null || contentType.isEmpty()) contentType = "application/json; charset=utf-8";
            byte[] body = new byte[0];
            if (resp.bodyBase64 != null) {
                body = Base64.decode(resp.bodyBase64, Base64.DEFAULT);
            } else if (resp.bodyText != null) {
                body = resp.bodyText.getBytes(StandardCharsets.UTF_8);
            }
            if (isHead) {
                body = new byte[0];
            }
            Response response = newFixedLengthResponse(new SimpleStatus(resp.status), contentType,
                new ByteArrayInputStream(body), body.length);
            // NanoHTTPD 默认会对可压缩的文本响应启用 gzip，并用 chunked 传输。浏览器的 CORS
            // 预检（204）收到 Content-Encoding: gzip + chunked 会直接报 ERR_INVALID_HTTP_RESPONSE，
            // 导致所有带 application/json 的跨域 POST 失败；这里统一关闭 gzip。
            response.setGzipEncoding(false);
            response.setChunkedTransfer(false);
            for (Map.Entry<String, String> e : otherHeaders.entrySet()) {
                response.addHeader(e.getKey(), e.getValue());
            }
            return response;
        }

        private Response jsonError(int status, String message) {
            String body = "{\"ok\":false,\"error\":\"" + message.replace("\"", "'") + "\"}";
            return newFixedLengthResponse(new SimpleStatus(status), "application/json; charset=utf-8", body);
        }

        private boolean isTextContentType(String contentType) {
            String ct = contentType.toLowerCase(Locale.ROOT);
            return ct.startsWith("text/") || ct.contains("application/json") || ct.contains("application/x-www-form-urlencoded") || ct.isEmpty();
        }

        private byte[] readFully(InputStream in, int length) throws IOException {
            byte[] data = new byte[length];
            int offset = 0;
            while (offset < length) {
                int n = in.read(data, offset, length - offset);
                if (n < 0) break;
                offset += n;
            }
            if (offset == length) return data;
            byte[] shorter = new byte[offset];
            System.arraycopy(data, 0, shorter, 0, offset);
            return shorter;
        }

        private JSObject toJSObject(Map<String, List<String>> params) {
            JSObject obj = new JSObject();
            if (params == null) return obj;
            for (Map.Entry<String, List<String>> e : params.entrySet()) {
                List<String> values = e.getValue();
                obj.put(e.getKey(), values != null && !values.isEmpty() ? values.get(0) : "");
            }
            return obj;
        }

        private JSObject toStringJSObject(Map<String, String> values) {
            JSObject obj = new JSObject();
            if (values == null) return obj;
            for (Map.Entry<String, String> e : values.entrySet()) {
                obj.put(e.getKey(), e.getValue() == null ? "" : e.getValue());
            }
            return obj;
        }
    }

    private JSObject buildStartResult() {
        List<String> addresses = collectLanAddresses();
        JSArray addrArr = new JSArray();
        JSArray urlArr = new JSArray();
        String firstUrl = "";
        for (String addr : addresses) {
            addrArr.put(addr);
            String url = "http://" + (addr.contains(":") ? "[" + addr + "]" : addr) + ":" + port;
            urlArr.put(url);
            if (firstUrl.isEmpty()) firstUrl = url;
        }
        JSObject result = new JSObject();
        result.put("port", port);
        result.put("addresses", addrArr);
        result.put("urls", urlArr);
        result.put("url", firstUrl);
        return result;
    }

    private List<String> collectLanAddresses() {
        final List<Map.Entry<Integer, String>> scored = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface ni = interfaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase(Locale.ROOT);
                // 移动数据/VPN/虚拟网卡通常不可从同一 Wi-Fi 的同伴访问
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun")
                    || name.startsWith("tap") || name.startsWith("dummy") || name.startsWith("p2p")) {
                    continue;
                }
                int score = 10;
                if (name.startsWith("wlan") || name.contains("wifi")) score = 100;
                else if (name.startsWith("eth")) score = 90;
                else if (name.startsWith("swlan") || name.contains("p2p")) score = 30;
                else if (name.startsWith("ap") || name.startsWith("softap")) score = 80;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address)) continue;
                    if (addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
                    scored.add(new java.util.AbstractMap.SimpleEntry<>(score, addr.getHostAddress()));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Unable to enumerate network interfaces", e);
        }
        scored.sort((a, b) -> Integer.compare(b.getKey(), a.getKey()));
        List<String> out = new ArrayList<>();
        for (Map.Entry<Integer, String> item : scored) {
            if (!out.contains(item.getValue())) out.add(item.getValue());
        }
        return out;
    }
}

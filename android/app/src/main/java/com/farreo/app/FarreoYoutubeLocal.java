package com.farreo.app;

import android.util.Base64;

import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.AudioTrackType;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamInfo;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Convierte un enlace de YouTube en un archivo de audio guardado en el movil.
 *
 * Todo ocurre en el propio telefono: el enlace se resuelve contra YouTube con
 * NewPipeExtractor y el audio se baja directo de YouTube a la carpeta privada de
 * la app. Nada pasa por el servidor de Farreo, y a proposito no se escribe el
 * enlace ni el titulo en los registros del sistema.
 */
final class FarreoYoutubeLocal {
    static final String USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0";
    /** YouTube limita la velocidad de peticiones grandes: se baja por tramos. */
    private static final long CHUNK_BYTES = 8L * 1024L * 1024L;
    private static final long MAX_AUDIO_BYTES = 400L * 1024L * 1024L;
    private static final int MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

    interface Progress {
        void onProgress(long received, long total);
    }

    static final class Result {
        String videoId;
        String title;
        String artist;
        long duration;
        String thumbnailDataUrl;
    }

    private static boolean initialized = false;

    private FarreoYoutubeLocal() {}

    private static synchronized void ensureInit() {
        if (initialized) return;
        NewPipe.init(new HttpDownloader());
        initialized = true;
    }

    /** Id de video de un enlace de YouTube, o null si no lo es. */
    static String parseVideoId(String url) {
        try {
            ensureInit();
            return ServiceList.YouTube.getStreamLHFactory().fromUrl(url.trim()).getId();
        } catch (Exception error) {
            return null;
        }
    }

    /** Lee los datos del video y guarda su mejor pista de audio en {@code target}. */
    static Result download(String url, File target, AtomicBoolean cancelled, Progress progress) throws Exception {
        ensureInit();
        String videoId = parseVideoId(url);
        if (videoId == null) throw new IOException("No es un enlace de YouTube valido.");

        StreamInfo info = StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=" + videoId);
        AudioStream audio = pickAudio(info.getAudioStreams());
        if (audio == null) throw new IOException("Este video no tiene una pista de audio descargable.");

        Result result = new Result();
        result.videoId = videoId;
        result.title = info.getName();
        result.artist = info.getUploaderName();
        result.duration = info.getDuration();

        long expected = audio.getItagItem() != null ? audio.getItagItem().getContentLength() : -1;
        File partial = new File(target.getPath() + ".part");
        try {
            downloadInChunks(audio.getContent(), partial, expected, cancelled, progress);
            if (target.exists() && !target.delete()) throw new IOException("No se pudo reemplazar el archivo.");
            if (!partial.renameTo(target)) throw new IOException("No se pudo guardar el archivo.");
        } finally {
            if (partial.exists()) //noinspection ResultOfMethodCallIgnored
                partial.delete();
        }

        // La portada es opcional: si falla, la cancion se guarda igual.
        try {
            result.thumbnailDataUrl = downloadThumbnail(info.getThumbnails());
        } catch (Exception ignored) {
            result.thumbnailDataUrl = null;
        }
        return result;
    }

    /** La de mas calidad entre las pistas originales; m4a primero porque es la mas compatible. */
    private static AudioStream pickAudio(List<AudioStream> streams) {
        AudioStream best = null;
        for (AudioStream stream : streams) {
            if (stream.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP || !stream.isUrl()) continue;
            AudioTrackType type = stream.getAudioTrackType();
            if (type != null && type != AudioTrackType.ORIGINAL) continue;
            if (best == null || score(stream) > score(best)) best = stream;
        }
        return best;
    }

    private static long score(AudioStream stream) {
        long bitrate = Math.max(stream.getAverageBitrate(), stream.getBitrate() / 1000);
        return bitrate * 10 + (stream.getFormat() == MediaFormat.M4A ? 5 : 0);
    }

    private static void downloadInChunks(String url, File partial, long expected, AtomicBoolean cancelled,
                                         Progress progress) throws IOException {
        long received = 0;
        long total = expected > 0 ? expected : -1;
        try (OutputStream output = new FileOutputStream(partial)) {
            while (total < 0 || received < total) {
                if (cancelled.get()) throw new IOException("Descarga cancelada.");
                long end = received + CHUNK_BYTES - 1;
                if (total > 0) end = Math.min(end, total - 1);
                HttpURLConnection connection = open(url);
                connection.setRequestProperty("Range", "bytes=" + received + "-" + end);
                try {
                    int status = connection.getResponseCode();
                    if (status == 416 && total < 0 && received > 0) break; // Fin sin tamano conocido.
                    if (status != 206 && status != 200) throw new IOException("YouTube respondio " + status + ".");
                    if (total < 0) total = totalFromContentRange(connection, status);
                    long chunkRead = 0;
                    try (InputStream input = connection.getInputStream()) {
                        byte[] buffer = new byte[64 * 1024];
                        int read;
                        while ((read = input.read(buffer)) != -1) {
                            if (cancelled.get()) throw new IOException("Descarga cancelada.");
                            output.write(buffer, 0, read);
                            received += read;
                            chunkRead += read;
                            if (received > MAX_AUDIO_BYTES) throw new IOException("El audio es demasiado grande.");
                            progress.onProgress(received, total);
                        }
                    }
                    if (status == 200) break; // El servidor mando el archivo entero.
                    if (chunkRead == 0) break;
                } finally {
                    connection.disconnect();
                }
            }
        }
        if (received == 0) throw new IOException("YouTube no envio audio.");
        if (total > 0 && received < total) throw new IOException("La descarga se corto antes de terminar.");
    }

    private static long totalFromContentRange(HttpURLConnection connection, int status) {
        if (status == 200) return connection.getContentLengthLong();
        String range = connection.getHeaderField("Content-Range"); // bytes 0-999/12345
        if (range == null) return -1;
        int slash = range.lastIndexOf('/');
        if (slash < 0) return -1;
        try {
            return Long.parseLong(range.substring(slash + 1).trim());
        } catch (NumberFormatException error) {
            return -1;
        }
    }

    private static String downloadThumbnail(List<Image> images) throws IOException {
        Image chosen = null;
        for (Image image : images) {
            if (chosen == null) {
                chosen = image;
                continue;
            }
            // La mas cercana a 480 px: suficiente para la lista y el reproductor.
            int width = image.getWidth() > 0 ? image.getWidth() : 480;
            int current = chosen.getWidth() > 0 ? chosen.getWidth() : 480;
            if (Math.abs(width - 480) < Math.abs(current - 480)) chosen = image;
        }
        if (chosen == null) return null;
        HttpURLConnection connection = open(chosen.getUrl());
        try {
            if (connection.getResponseCode() != 200) return null;
            String type = connection.getContentType();
            if (type == null || !type.startsWith("image/")) type = "image/jpeg";
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[32 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    bytes.write(buffer, 0, read);
                    if (bytes.size() > MAX_THUMBNAIL_BYTES) return null;
                }
            }
            return "data:" + type.split(";")[0] + ";base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", USER_AGENT);
        return connection;
    }

    /** Las peticiones de NewPipeExtractor, con el cliente HTTP de Android. */
    private static final class HttpDownloader extends Downloader {
        @Override
        public Response execute(Request request) throws IOException, ReCaptchaException {
            HttpURLConnection connection = (HttpURLConnection) new URL(request.url()).openConnection();
            try {
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestMethod(request.httpMethod());
                connection.setRequestProperty("User-Agent", USER_AGENT);
                for (Map.Entry<String, List<String>> header : request.headers().entrySet()) {
                    StringBuilder value = new StringBuilder();
                    for (String part : header.getValue()) {
                        if (value.length() > 0) value.append(", ");
                        value.append(part);
                    }
                    connection.setRequestProperty(header.getKey(), value.toString());
                }
                byte[] body = request.dataToSend();
                if (body != null) {
                    connection.setDoOutput(true);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(body);
                    }
                }

                int code = connection.getResponseCode();
                if (code == 429) throw new ReCaptchaException("YouTube pide verificacion", request.url());
                InputStream stream = code >= 400 ? connection.getErrorStream() : connection.getInputStream();
                String text = "";
                if (stream != null) {
                    try (InputStream input = stream) {
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                        byte[] buffer = new byte[32 * 1024];
                        int read;
                        while ((read = input.read(buffer)) != -1) bytes.write(buffer, 0, read);
                        text = bytes.toString(StandardCharsets.UTF_8.name());
                    }
                }
                // La linea de estado llega con clave null: el extractor solo quiere cabeceras.
                Map<String, List<String>> headers = new java.util.HashMap<>();
                for (Map.Entry<String, List<String>> header : connection.getHeaderFields().entrySet()) {
                    if (header.getKey() != null) headers.put(header.getKey(), header.getValue());
                }
                return new Response(code, connection.getResponseMessage(), headers, text, connection.getURL().toString());
            } finally {
                connection.disconnect();
            }
        }
    }
}

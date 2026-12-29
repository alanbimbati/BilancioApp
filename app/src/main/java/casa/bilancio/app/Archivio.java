package casa.bilancio.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * What the page may do on disk: list, read and write files under the one data folder the user picked,
 * which is the folder Syncthing keeps in step with the PC and the Pi. Paths are relative to it and may not
 * climb out of it.
 */
public class Archivio {

    static final int SCEGLI_CARTELLA = 41;
    static final int SCEGLI_CARTELLA_SPESA = 43;

    private final Activity activity;
    private final SharedPreferences prefs;

    Archivio(Activity activity) {
        this.activity = activity;
        this.prefs = activity.getSharedPreferences("bilancio", Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public String cartella() {
        return prefs.getString("cartella", "");
    }

    @JavascriptInterface
    public boolean permesso() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) return Environment.isExternalStorageManager();
        return activity.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    @JavascriptInterface
    public void chiediPermesso() {
        activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:" + activity.getPackageName()));
                activity.startActivity(i);
            } else {
                activity.requestPermissions(new String[]{
                        android.Manifest.permission.READ_EXTERNAL_STORAGE,
                        android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
            }
        });
    }

    @JavascriptInterface
    public void scegliCartella() {
        activity.runOnUiThread(() ->
                activity.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), SCEGLI_CARTELLA));
    }

    /** "" when taken; otherwise why not: the finances must never end up around or inside the shared list. */
    @JavascriptInterface
    public String impostaCartella(String percorso) {
        String spesa = spesaCartellaScelta();
        // Picking again the folder already in use changes nothing, and is where an old list may still sit.
        boolean uguale = !cartella().isEmpty() && canonica(percorso).equals(canonica(cartella()));
        if (!uguale && !spesa.isEmpty() && annidate(spesa, percorso)) {
            return "Questa cartella contiene la lista della spesa, o ci sta dentro: scegline un’altra.";
        }
        prefs.edit().putString("cartella", percorso).apply();
        return "";
    }

    // ---------- the shopping list: a folder of its own, never around or inside the finances, so it can be shared alone ----------

    @JavascriptInterface
    public String spesaCartellaScelta() {
        return prefs.getString("cartellaSpesa", "");
    }

    /** The chosen folder; else where 1.15 left a list, until it is moved; else the proposed one. */
    @JavascriptInterface
    public String spesaCartella() {
        String scelta = spesaCartellaScelta();
        if (!scelta.isEmpty()) return scelta;
        if (cartella().isEmpty()) return "";
        String vecchia = cartella() + "/Spesa";
        String[] nomi = new File(vecchia).list();
        if (nomi != null) for (String n : nomi) if (nomeSpesa(n)) return vecchia;
        return spesaProposta();
    }

    /** "" when no place on this phone is free of the finances: the person then picks one. */
    @JavascriptInterface
    public String spesaProposta() {
        String memoria = Environment.getExternalStorageDirectory().getAbsolutePath();
        for (String p : new String[]{memoria + "/Ortix/Spesa", memoria + "/Documents/Spesa Ortix"}) {
            if (spesaNonVa(p).isEmpty()) return p;
        }
        return "";
    }

    /** Why a folder cannot be the shared list, "" when it can. */
    @JavascriptInterface
    public String spesaNonVa(String percorso) {
        if (percorso.isEmpty()) return "Scegli una cartella per la spesa.";
        for (String finanze : conFinanze()) {
            if (annidate(percorso, finanze)) return "È insieme alle finanze: chi riceve la cartella le potrebbe vedere.";
        }
        String[] nomi = new File(percorso).list();
        if (nomi != null) for (String n : nomi) {
            if (!n.startsWith(".") && !n.startsWith("~") && !nomeSpesa(n)) {
                return "In questa cartella ci sono altri file, che vedrebbe anche chi la riceve: scegline una vuota.";
            }
        }
        return "";
    }

    /** The data folder, the folder Syncthing shares around it, and Ortix's folder for this app. */
    private List<String> conFinanze() {
        List<String> out = new ArrayList<>();
        String dati = cartella();
        if (!dati.isEmpty()) {
            out.add(dati);
            for (File f = new File(dati).getParentFile(); f != null; f = f.getParentFile()) {
                if (new File(f, ".stfolder").exists()) out.add(f.getPath());
            }
        }
        try {
            String ortix = new JSONObject(CentroOrtix.stato(activity)).optString("percorso");
            if (!ortix.isEmpty()) out.add(ortix);
        } catch (JSONException ignored) {
            // stato() always answers with JSON
        }
        return out;
    }

    // Android's shared storage does not tell upper from lower case.
    private static String canonica(String percorso) {
        File f = new File(percorso);
        try {
            f = f.getCanonicalFile();
        } catch (IOException ignored) {
            f = f.getAbsoluteFile();
        }
        return f.getPath().toLowerCase(Locale.ROOT);
    }

    private static boolean annidate(String a, String b) {
        String x = canonica(a) + "/", y = canonica(b) + "/";
        return x.startsWith(y) || y.startsWith(x);
    }

    @JavascriptInterface
    public void scegliCartellaSpesa() {
        activity.runOnUiThread(() ->
                activity.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), SCEGLI_CARTELLA_SPESA));
    }

    @JavascriptInterface
    public void impostaCartellaSpesa(String percorso) {
        if (!spesaNonVa(percorso).isEmpty()) return;
        new File(percorso).mkdirs();
        prefs.edit().putString("cartellaSpesa", percorso).apply();
    }

    private static boolean nomeSpesa(String nome) {
        return nome.matches("spesa-[a-z0-9]+(\\.sync-conflict-[A-Za-z0-9-]+)?\\.json");
    }

    /** The list's files, or null when the folder cannot be read. A list never written yet is empty, not broken. */
    @JavascriptInterface
    public String spesaElenco() {
        String base = spesaCartella();
        if (base.isEmpty()) return null;
        // A chosen folder that has vanished is reported; the proposed one is made on the first write.
        if (spesaCartellaScelta().isEmpty()) return spesaElencoIn(base);
        return new File(base).isDirectory() ? spesaElencoIn(base) : null;
    }

    @JavascriptInterface
    public String spesaElencoIn(String percorso) {
        File dir = new File(percorso);
        String[] nomi = dir.list();
        if (nomi == null) return dir.exists() ? null : "[]";
        JSONArray out = new JSONArray();
        for (String n : nomi) if (nomeSpesa(n)) out.put(n);
        return out.toString();
    }

    @JavascriptInterface
    public String spesaLeggi(String nome) {
        return spesaLeggiIn(spesaCartella(), nome);
    }

    @JavascriptInterface
    public String spesaLeggiIn(String percorso, String nome) {
        return nomeSpesa(nome) ? leggiFile(new File(percorso, nome)) : null;
    }

    @JavascriptInterface
    public String spesaScrivi(String nome, String testo) {
        String base = spesaCartella();
        File dir = new File(base);
        boolean scelta = !spesaCartellaScelta().isEmpty();
        if (!nomeSpesa(nome) || base.isEmpty() || (scelta && !dir.isDirectory())) return "La cartella della spesa non c'è";
        String errore = scriviSu(new File(dir, nome), testo);
        // Once used, the proposed folder stays the list's even if the data folder changes.
        if (errore.isEmpty() && !scelta) impostaCartellaSpesa(base);
        return errore;
    }

    /** Writes into the folder the list is moving to, which is checked first. Returns "" or the error. */
    @JavascriptInterface
    public String spesaScriviIn(String percorso, String nome, String testo) {
        String no = spesaNonVa(percorso);
        if (!no.isEmpty()) return no;
        return nomeSpesa(nome) ? scriviSu(new File(percorso, nome), testo) : "Nome non valido";
    }

    /** Removes a list file left behind by a move; nothing but list files can be named. */
    @JavascriptInterface
    public boolean spesaRimuovi(String percorso, String nome) {
        return nomeSpesa(nome) && new File(percorso, nome).delete();
    }

    @JavascriptInterface
    public void detta() {
        activity.runOnUiThread(() -> activity.startActivity(new Intent(activity, VoceActivity.class)));
    }

    @JavascriptInterface
    public String centroStato() {
        return CentroOrtix.stato(activity);
    }

    /** The picker answers with a tree URI; the files are then reached by path, which "all files" access allows. */
    static String percorsoDa(Uri albero) {
        String id = DocumentsContract.getTreeDocumentId(albero);
        int due = id.indexOf(':');
        if (due < 0) return null;
        String volume = id.substring(0, due), resto = id.substring(due + 1);
        String radice = "primary".equals(volume)
                ? Environment.getExternalStorageDirectory().getAbsolutePath()
                : "/storage/" + volume;
        return resto.isEmpty() ? radice : radice + "/" + resto;
    }

    private File dentro(String relativo) {
        String base = cartella();
        if (base.isEmpty() || relativo.contains("..")) return null;
        return new File(base, relativo);
    }

    @JavascriptInterface
    public String elenco(String sottocartella) {
        JSONArray out = new JSONArray();
        File dir = dentro(sottocartella);
        File[] figli = dir == null ? null : dir.listFiles();
        if (figli == null) return out.toString();
        try {
            // Folders too: every portfolio is a folder of yearly files.
            for (File f : figli) {
                out.put(new JSONObject().put("nome", f.getName()).put("dir", f.isDirectory())
                        .put("mtime", f.lastModified()).put("size", f.isFile() ? f.length() : 0));
            }
        } catch (Exception ignored) {
            // a JSONException here cannot happen with plain strings and numbers
        }
        return out.toString();
    }

    @JavascriptInterface
    public String leggi(String relativo) {
        File f = dentro(relativo);
        return f == null ? null : leggiFile(f);
    }

    private static String leggiFile(File f) {
        if (!f.isFile()) return null;
        try {
            return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    /** Moves a folder into .cestino beside the data, stamped with the time, so it can be brought back. Returns "" or the error. */
    @JavascriptInterface
    public String cestina(String relativo) {
        File f = dentro(relativo);
        if (f == null || relativo.trim().isEmpty() || !f.exists()) return "Non trovo " + relativo;
        File cestino = dentro(".cestino");
        if (!cestino.isDirectory() && !cestino.mkdirs()) return "Non riesco a creare " + cestino;
        File dest = new File(cestino, relativo.replace('/', '_') + "_" + System.currentTimeMillis());
        return f.renameTo(dest) ? "" : "Non riesco a spostare " + relativo;
    }

    /** Copies a file byte for byte, replacing the destination in one step. Returns "" or the error. */
    @JavascriptInterface
    public String copia(String da, String a) {
        File f = dentro(da), dest = dentro(a);
        if (f == null || dest == null || !f.isFile()) return "Non trovo " + da;
        try {
            File dir = dest.getParentFile();
            if (dir != null && !dir.isDirectory() && !dir.mkdirs()) return "Non riesco a creare " + dir;
            byte[] dati = Files.readAllBytes(f.toPath());
            File tmp = new File(dir, "." + dest.getName() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(dati);
                out.getFD().sync();
            }
            if (!tmp.renameTo(dest)) return "Non riesco a copiare " + da;
            return Arrays.equals(dati, Files.readAllBytes(dest.toPath())) ? "" : "La copia di " + da + " non è uguale";
        } catch (Exception e) {
            return e.getMessage() == null ? e.toString() : e.getMessage();
        }
    }

    /**
     * The only way the page can delete a file: it must be a Syncthing conflict copy, and the backup must hold
     * the same bytes right now. Returns "" or the error.
     */
    @JavascriptInterface
    public String eliminaCopia(String relativo, String backup) {
        File f = dentro(relativo), b = dentro(backup);
        if (f == null || b == null || !f.isFile()) return "Non trovo " + relativo;
        if (!f.getName().contains(".sync-conflict-") || !backup.startsWith(".cestino/")) return relativo + " non è una copia in conflitto";
        try {
            if (!b.isFile() || !Arrays.equals(Files.readAllBytes(f.toPath()), Files.readAllBytes(b.toPath()))) return "Manca il backup di " + relativo;
            Files.delete(f.toPath());
            return "";
        } catch (Exception e) {
            return e.getMessage() == null ? e.toString() : e.getMessage();
        }
    }

    /** Returns "" when written, otherwise the error. Written beside the file and renamed over it, so Syncthing never sends half a year. */
    @JavascriptInterface
    public String scrivi(String relativo, String testo) {
        File f = dentro(relativo);
        if (f == null) return "Cartella dati non impostata";
        return scriviSu(f, testo);
    }

    private static String scriviSu(File f, String testo) {
        try {
            File dir = f.getParentFile();
            if (dir != null && !dir.isDirectory() && !dir.mkdirs()) return "Non riesco a creare " + dir;
            File tmp = new File(dir, "." + f.getName() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(testo.getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!tmp.renameTo(f)) return "Non riesco a salvare " + f.getName();
            return "";
        } catch (Exception e) {
            return e.getMessage() == null ? e.toString() : e.getMessage();
        }
    }
}

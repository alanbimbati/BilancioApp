package casa.bilancio.app;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Copies the data folder into another one without ever replacing or deleting a file: the originals stay where
 * they are, because another device may still be sharing them. A file already there with the same bytes counts as
 * arrived; one with the same name and other bytes stops everything before the first write.
 */
final class Trasloco {

    private Trasloco() { }

    /** Paths are relative to the folder being copied. */
    static final class Confronto {
        final List<String> mancano = new ArrayList<>();
        final List<String> diversi = new ArrayList<>();
        int uguali;
        long byteDaCopiare;
        String errore = "";
    }

    /** Syncthing's own marker, history and unfinished files belong to the folder, not to the data. */
    static boolean saltato(String nome) {
        return nome.equals(".stfolder") || nome.equals(".stversions") || nome.equals(".stignore")
                || nome.startsWith(".syncthing.") || nome.startsWith("~syncthing~")
                || (nome.startsWith(".") && nome.endsWith(".tmp"));
    }

    static Confronto confronta(File da, File a) {
        Confronto c = new Confronto();
        if (!da.isDirectory()) c.errore = "Non trovo la cartella " + da.getPath();
        else guarda(da, a, "", c);
        return c;
    }

    private static void guarda(File da, File a, String dentro, Confronto c) {
        File[] figli = da.listFiles();
        if (figli == null) {
            c.errore = "Non riesco a leggere " + da.getPath();
            return;
        }
        Arrays.sort(figli);
        for (File f : figli) {
            if (saltato(f.getName()) || collegamento(f)) continue;
            String nome = dentro + f.getName();
            File arrivo = new File(a, f.getName());
            if (f.isDirectory()) {
                if (arrivo.exists() && !arrivo.isDirectory()) c.diversi.add(nome);
                else guarda(f, arrivo, nome + "/", c);
            } else if (!arrivo.exists()) {
                c.mancano.add(nome);
                c.byteDaCopiare += f.length();
            } else if (arrivo.isFile() && stessiByte(f, arrivo)) {
                c.uguali++;
            } else {
                c.diversi.add(nome);
            }
        }
    }

    /** "" when every file of {@code da} is now in {@code a} with the same bytes; otherwise why not. Nothing is switched here. */
    static String copia(File da, File a) {
        Confronto prima = confronta(da, a);
        if (!prima.errore.isEmpty()) return prima.errore;
        if (!prima.diversi.isEmpty()) {
            return "In " + a.getName() + " c’è già " + prima.diversi.get(0) + " con un contenuto diverso: non ho copiato niente.";
        }
        if (!a.isDirectory() && !a.mkdirs()) return "Non riesco a creare " + a.getPath();
        if (a.getUsableSpace() < prima.byteDaCopiare + 1024 * 1024) return "Non c’è abbastanza spazio libero per la copia.";
        for (String nome : prima.mancano) {
            String errore = copiaUno(new File(da, nome), new File(a, nome));
            if (!errore.isEmpty()) return errore;
        }
        Confronto dopo = confronta(da, a);
        if (!dopo.errore.isEmpty()) return dopo.errore;
        if (!dopo.mancano.isEmpty() || !dopo.diversi.isEmpty()) {
            String quale = dopo.diversi.isEmpty() ? dopo.mancano.get(0) : dopo.diversi.get(0);
            return "La copia non torna uguale (" + quale + "): resto sulla cartella di prima.";
        }
        return "";
    }

    // Written under the name Syncthing gives its own unfinished files, so a half copy is never sent around;
    // read back, and only then given its name.
    private static String copiaUno(File da, File a) {
        File dir = a.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) return "Non riesco a creare " + dir.getPath();
        File tmp = new File(dir, ".syncthing." + a.getName() + ".tmp");
        try {
            // A file Syncthing is changing right now is read again rather than copied by halves.
            boolean uguale = false;
            for (int giro = 0; giro < 3 && !uguale; giro++) {
                try (InputStream in = new FileInputStream(da); FileOutputStream out = new FileOutputStream(tmp)) {
                    byte[] b = new byte[64 * 1024];
                    for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                    out.getFD().sync();
                }
                uguale = stessiByte(da, tmp);
            }
            if (!uguale) return "Non riesco a copiare " + da.getName() + ": sta cambiando.";
            if (a.exists()) return a.getName() + " è comparso mentre copiavo: non l’ho toccato.";
            // java.io only: java.nio.file came with Android 8.
            return tmp.renameTo(a) ? "" : "Non riesco a dare il nome a " + a.getName() + ".";
        } catch (IOException e) {
            return "Non riesco a copiare " + da.getName() + ": " + (e.getMessage() == null ? e.toString() : e.getMessage());
        } finally {
            // Only ever the unfinished copy made a moment ago.
            if (tmp.exists()) tmp.delete();
        }
    }

    /** A symbolic link: its real place is not the one its name says. Followed nowhere, copied never. */
    static boolean collegamento(File f) {
        try {
            File dir = f.getAbsoluteFile().getParentFile();
            File qui = dir == null ? f.getAbsoluteFile() : new File(dir.getCanonicalFile(), f.getName());
            return !qui.getCanonicalFile().equals(qui);
        } catch (IOException e) {
            return true;
        }
    }

    /** The whole file, with java.io: the app also runs on Android 7. */
    static byte[] tutto(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream((int) Math.max(32, f.length()));
            byte[] b = new byte[64 * 1024];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            return out.toByteArray();
        }
    }

    static boolean stessiByte(File x, File y) {
        if (x.length() != y.length()) return false;
        try (InputStream a = new BufferedInputStream(new FileInputStream(x)); InputStream b = new BufferedInputStream(new FileInputStream(y))) {
            byte[] p = new byte[64 * 1024], q = new byte[64 * 1024];
            while (true) {
                int n = leggiTutto(a, p), m = leggiTutto(b, q);
                if (n != m || !Arrays.equals(p, q)) return false;
                if (n < p.length) return true;
            }
        } catch (IOException e) {
            return false;
        }
    }

    private static int leggiTutto(InputStream in, byte[] b) throws IOException {
        int tot = 0;
        for (int n; tot < b.length && (n = in.read(b, tot, b.length - tot)) > 0; ) tot += n;
        // What is left of the buffer from the round before must not decide the comparison.
        Arrays.fill(b, tot, b.length, (byte) 0);
        return tot;
    }
}

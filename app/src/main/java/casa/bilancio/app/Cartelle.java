package casa.bilancio.app;

import java.io.File;
import java.io.IOException;
import java.util.Locale;

/**
 * Where the data is, with no question asked: the folder chosen in an older version or in the advanced settings,
 * otherwise Ortix/Bilancio in the shared storage. The same rules are written for the Linux version in
 * docs/cartella-dati.md. Nothing here needs Android, so it is tested on the PC.
 */
final class Cartelle {

    private Cartelle() { }

    static String predefinita(String memoria) {
        return memoria + "/Ortix/Bilancio";
    }

    static String attuale(String scelta, String memoria) {
        return scelta == null || scelta.isEmpty() ? predefinita(memoria) : scelta;
    }

    // Android's shared storage does not tell upper from lower case.
    static String canonica(String percorso) {
        File f = new File(percorso);
        try {
            f = f.getCanonicalFile();
        } catch (IOException ignored) {
            f = f.getAbsoluteFile();
        }
        return f.getPath().toLowerCase(Locale.ROOT);
    }

    static boolean stessa(String a, String b) {
        return canonica(a).equals(canonica(b));
    }

    /** True when one is the other, or inside it. */
    static boolean annidate(String a, String b) {
        String x = canonica(a) + "/", y = canonica(b) + "/";
        return x.startsWith(y) || y.startsWith(x);
    }

    /**
     * Why the folder in use cannot be copied into the default one, "" when it can. Only who chose a folder
     * elsewhere is offered the copy; one folder inside the other would be copied into itself.
     */
    static String nonSiTrasloca(String scelta, String memoria, String spesa) {
        String arrivo = predefinita(memoria);
        if (scelta == null || scelta.isEmpty() || stessa(scelta, arrivo)) return "I dati sono già in Ortix/Bilancio.";
        if (annidate(scelta, arrivo)) return "La cartella di adesso e Ortix/Bilancio sono una dentro l’altra.";
        if (spesa != null && !spesa.isEmpty() && annidate(spesa, arrivo)) {
            return "In Ortix/Bilancio c’è la lista della spesa, che deve restare separata dalle finanze.";
        }
        return "";
    }

    /** The folder Syncthing shares, recognised by its .stfolder: this one or the nearest one around it; "" if none. */
    static String segnale(String cartella) {
        for (File f = new File(cartella); f != null; f = f.getParentFile()) {
            if (new File(f, ".stfolder").exists()) return f.getPath();
        }
        return "";
    }
}

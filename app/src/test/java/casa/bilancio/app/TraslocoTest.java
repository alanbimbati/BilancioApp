package casa.bilancio.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;

/** The move from a folder chosen in 1.16 to Ortix/Bilancio, on invented files. */
public class TraslocoTest {

    private static final String ANNO = "id,data,importo,persona,conto,tipologia,categoria,descrizione\n1,2026-03-01,-12.50,Anna,Banca,Spesa,Casa,Pane\n";

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File da, a;

    @Before
    public void cartelle() throws IOException {
        da = tmp.newFolder("Documents", "Casa", "Bilancio", "dati");
        a = new File(tmp.getRoot(), "Ortix/Bilancio");
        scrivi(da, "Anna/Banca/portafoglio.json", "{\"valuta\":\"EUR\"}");
        scrivi(da, "Anna/Banca/2026.csv", ANNO);
        scrivi(da, "Anna/Cold/2025.sync-conflict-20260101-101010-ABCDEFG.csv", "copia in conflitto");
        scrivi(da, ".cestino/Anna_Vecchio_1700000000000/2024.csv", "nel cestino");
        scrivi(da, "regole.json", "{\"regole\":[]}");
    }

    private static void scrivi(File base, String nome, String testo) throws IOException {
        File f = new File(base, nome);
        f.getParentFile().mkdirs();
        Files.write(f.toPath(), testo.getBytes(StandardCharsets.UTF_8));
    }

    /** Every file under a folder with its contents. */
    private static Map<String, String> foto(File base) throws IOException {
        Map<String, String> out = new TreeMap<>();
        if (!base.exists()) return out;
        try (Stream<java.nio.file.Path> s = Files.walk(base.toPath())) {
            for (java.nio.file.Path p : (Iterable<java.nio.file.Path>) s::iterator) {
                if (Files.isRegularFile(p)) out.put(base.toPath().relativize(p).toString(), new String(Files.readAllBytes(p), StandardCharsets.UTF_8));
            }
        }
        return out;
    }

    @Test
    public void lAnteprimaNonScriveNiente() throws IOException {
        Trasloco.Confronto c = Trasloco.confronta(da, a);
        assertEquals("", c.errore);
        assertEquals(5, c.mancano.size());
        assertEquals(0, c.uguali);
        assertTrue(c.diversi.isEmpty());
        assertFalse("la cartella di arrivo non nasce per un’anteprima", a.exists());
    }

    @Test
    public void copiaTuttoELasciaGliOriginali() throws IOException {
        Map<String, String> prima = foto(da);
        assertEquals("", Trasloco.copia(da, a));
        assertEquals(prima, foto(a));
        assertEquals("gli originali non sono stati toccati", prima, foto(da));
        Trasloco.Confronto dopo = Trasloco.confronta(da, a);
        assertEquals(5, dopo.uguali);
        assertTrue(dopo.mancano.isEmpty() && dopo.diversi.isEmpty());
    }

    @Test
    public void ilSegnaleELaStoriaDiSyncthingNonSiCopiano() throws IOException {
        assertTrue(new File(da, ".stfolder").mkdir());
        scrivi(da, ".stversions/Anna/Banca/2026~20260101-000000.csv", "vecchia versione");
        scrivi(da, ".stignore", "*.bak");
        scrivi(da, "Anna/Banca/.syncthing.2026.csv.tmp", "a metà");
        scrivi(da, "Anna/Banca/.2026.csv.tmp", "a metà");
        assertEquals("", Trasloco.copia(da, a));
        assertFalse("altrimenti Syncthing crederebbe già condivisa la cartella nuova", new File(a, ".stfolder").exists());
        assertFalse(new File(a, ".stversions").exists());
        assertFalse(new File(a, ".stignore").exists());
        assertArrayEquals(new String[]{"2026.csv", "portafoglio.json"}, ordinati(new File(a, "Anna/Banca")));
    }

    private static String[] ordinati(File dir) {
        String[] nomi = dir.list();
        Arrays.sort(nomi);
        return nomi;
    }

    @Test
    public void cartellaDiArrivoGiaPienaDegliStessiFile() throws IOException {
        scrivi(a, "Anna/Banca/portafoglio.json", "{\"valuta\":\"EUR\"}");
        scrivi(a, "Anna/Banca/2026.csv", ANNO);
        scrivi(a, "Bea/Conto/2026.csv", "di un’altra persona");
        Trasloco.Confronto c = Trasloco.confronta(da, a);
        assertEquals(2, c.uguali);
        assertEquals(3, c.mancano.size());
        assertEquals("", Trasloco.copia(da, a));
        assertEquals("ciò che c’era in più resta", "di un’altra persona", foto(a).get("Bea/Conto/2026.csv"));
        assertEquals(6, foto(a).size());
    }

    @Test
    public void cartellaDiArrivoConUnFileDiversoNienteVieneScritto() throws IOException {
        scrivi(a, "Anna/Banca/2026.csv", ANNO.replace("Pane", "Latte"));
        Map<String, String> arrivo = foto(a), origine = foto(da);
        Trasloco.Confronto c = Trasloco.confronta(da, a);
        assertEquals(Arrays.asList("Anna/Banca/2026.csv"), c.diversi);
        String errore = Trasloco.copia(da, a);
        assertTrue(errore, errore.contains("Anna/Banca/2026.csv"));
        assertEquals("nemmeno i file che mancavano", arrivo, foto(a));
        assertEquals(origine, foto(da));
    }

    @Test
    public void unFileDoveServeUnaCartellaFermaTutto() throws IOException {
        scrivi(a, "Anna", "un file che si chiama come una persona");
        assertEquals(Arrays.asList("Anna"), Trasloco.confronta(da, a).diversi);
        assertFalse(Trasloco.copia(da, a).isEmpty());
        assertEquals(1, foto(a).size());
    }

    @Test
    public void ripresaDopoUnInterruzione() throws IOException {
        // Half a copy from the time before: one file arrived, one was left under its temporary name.
        scrivi(a, "regole.json", "{\"regole\":[]}");
        scrivi(a, "Anna/Banca/.syncthing.2026.csv.tmp", "mezza co");
        assertEquals("", Trasloco.copia(da, a));
        assertEquals(foto(da), foto(a));
    }

    @Test
    public void stessaLunghezzaAltriByteNonEUguale() throws IOException {
        scrivi(a, "regole.json", "{\"regole\":[}");
        assertEquals(Arrays.asList("regole.json"), Trasloco.confronta(da, a).diversi);
    }

    @Test
    public void fileGrandiSiConfrontanoFinoInFondo() throws IOException {
        byte[] grande = new byte[200_000];
        Arrays.fill(grande, (byte) 'x');
        Files.write(new File(da, "grande.csv").toPath(), grande);
        assertEquals("", Trasloco.copia(da, a));
        assertArrayEquals(grande, Files.readAllBytes(new File(a, "grande.csv").toPath()));
        grande[199_999] = 'y';
        Files.write(new File(da, "grande.csv").toPath(), grande);
        assertEquals(Arrays.asList("grande.csv"), Trasloco.confronta(da, a).diversi);
    }

    @Test
    public void cartellaDiPartenzaSparita() {
        Trasloco.Confronto c = Trasloco.confronta(new File(tmp.getRoot(), "non-c-e"), a);
        assertFalse(c.errore.isEmpty());
        assertFalse(Trasloco.copia(new File(tmp.getRoot(), "non-c-e"), a).isEmpty());
        assertFalse(a.exists());
    }
}

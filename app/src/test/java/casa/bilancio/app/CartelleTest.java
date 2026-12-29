package casa.bilancio.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;

/** Invented folders in a temporary directory stand for the phone's shared storage. */
public class CartelleTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private String memoria() {
        return tmp.getRoot().getPath();
    }

    @Test
    public void primoAvvioSenzaSceltaUsaOrtixBilancio() {
        assertEquals(memoria() + "/Ortix/Bilancio", Cartelle.attuale("", memoria()));
        assertEquals(memoria() + "/Ortix/Bilancio", Cartelle.attuale(null, memoria()));
    }

    @Test
    public void chiAggiornaConUnaCartellaAltroveLaTiene() {
        String scelta = memoria() + "/Documents/Casa/Bilancio/dati";
        assertEquals(scelta, Cartelle.attuale(scelta, memoria()));
        assertEquals("", Cartelle.nonSiTrasloca(scelta, memoria(), memoria() + "/Ortix/Spesa"));
    }

    @Test
    public void nienteCopiaDaOrtixBilancioSuSeStessa() {
        assertFalse(Cartelle.nonSiTrasloca("", memoria(), "").isEmpty());
        assertFalse(Cartelle.nonSiTrasloca(memoria() + "/Ortix/Bilancio", memoria(), "").isEmpty());
        assertFalse("maiuscole diverse, stessa cartella", Cartelle.nonSiTrasloca(memoria() + "/ortix/bilancio/", memoria(), "").isEmpty());
        assertFalse("una dentro l’altra", Cartelle.nonSiTrasloca(memoria() + "/Ortix/Bilancio/dati", memoria(), "").isEmpty());
        assertFalse("una intorno all’altra", Cartelle.nonSiTrasloca(memoria() + "/Ortix", memoria(), "").isEmpty());
    }

    @Test
    public void leFinanzeNonVannoDoveStaLaSpesa() {
        String scelta = memoria() + "/Documents/dati";
        assertFalse(Cartelle.nonSiTrasloca(scelta, memoria(), memoria() + "/Ortix/Bilancio/Spesa").isEmpty());
        assertFalse(Cartelle.nonSiTrasloca(scelta, memoria(), memoria() + "/Ortix").isEmpty());
        assertEquals("", Cartelle.nonSiTrasloca(scelta, memoria(), memoria() + "/Ortix/Spesa"));
        assertFalse("Bilancio2 non è dentro Bilancio", Cartelle.annidate(memoria() + "/Ortix/Bilancio2", memoria() + "/Ortix/Bilancio"));
    }

    @Test
    public void ilSegnaleDiSyncthingSiRiconosceAncheIntorno() throws Exception {
        File dati = tmp.newFolder("Documents", "Casa", "Bilancio", "dati");
        assertEquals("", Cartelle.segnale(dati.getPath()));
        File casa = new File(tmp.getRoot(), "Documents/Casa");
        assertTrue(new File(casa, ".stfolder").mkdir());
        assertEquals(casa.getPath(), Cartelle.segnale(dati.getPath()));
        assertTrue(new File(dati, ".stfolder").mkdir());
        assertEquals("vince la più vicina", dati.getPath(), Cartelle.segnale(dati.getPath()));
    }
}

package app.privacynotes.backupfolder

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackupReceiptTest {
    @Test
    fun anUpgradeDoesNotClaimOldBackupsWhenTheFirstNewOneIsSaved() {
        val old = "content://files.example/tree/folder/document/old"
        val fresh = "content://files.example/tree/folder/document/fresh"
        var saved: Set<String>? = null
        fun open() = BackupReceipts({ saved.orEmpty() }, { saved = it; true })
        assertFalse(open().present(old) { error("Unexpected provider query") })
        open().record(fresh)
        val listed = listOf(old, fresh).filter { ref -> open().present(ref) { ref == fresh } }
        assertEquals(listOf(fresh), listed)
        assertThrows(IOException::class.java) { open().present(fresh) { throw IOException() } }
        assertFalse(open().owns(old))
        assertTrue(open().owns(fresh))
        open().forget(fresh)
        assertFalse(open().owns(old))
    }

    @Test
    fun onlyRecordedReferencesSurviveReopening() {
        var saved = emptySet<String>()
        fun open() = BackupReceipts({ saved }, { saved = it; true })
        val ref = "content://files.example/tree/folder/document/child"
        assertFalse(open().owns(ref))
        open().record(ref)
        assertTrue(open().owns(ref))
        assertFalse(open().owns(ref + "2"))
        open().forget(ref)
        assertFalse(open().owns(ref))
    }
}

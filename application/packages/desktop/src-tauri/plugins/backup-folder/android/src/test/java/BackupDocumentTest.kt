package app.privacynotes.backupfolder

import java.io.FileNotFoundException
import java.io.IOException
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BackupDocumentTest {
    @Test
    fun aNewDocumentMustBelongToTheSelectedTree() {
        fun accepts(scheme: String = "content", provider: String = "files.example", tree: String = "folder",
                    id: String = "child", document: Boolean = true) =
            inBackupTree(scheme, provider, "files.example", document, tree, "folder", id)
        assertTrue(accepts())
        assertFalse(accepts(scheme = "file"))
        assertFalse(accepts(provider = "other.example"))
        assertFalse(accepts(tree = "other"))
        assertFalse(accepts(document = false))
        assertFalse(accepts(id = "folder"))
    }

    @Test
    fun missingRowsAreAbsentAndIncompleteRowsNeverAuthorizeDeletion() {
        val name = "privacynotes-backup-2026-12-14-1200-phone (1).pnbackupz"
        fun row(id: String? = "child", label: String? = name, mime: String? = "application/octet-stream") =
            backupPresent("child") { BackupRow(id, label, mime) }
        assertTrue(row())
        assertFalse(backupPresent("child") { null })
        assertFalse(backupPresent("child") { throw FileNotFoundException() })
        assertThrows(IOException::class.java) { backupPresent("child") { throw IOException() } }
        assertThrows(SecurityException::class.java) { row(id = "other") }
        assertThrows(SecurityException::class.java) { row(label = null) }
        assertThrows(SecurityException::class.java) { row(mime = null) }
    }

    @Test
    fun unrelatedFilesAndDirectoriesAnswerLikeAnAbsentBackup() {
        val name = "privacynotes-backup-2026-12-14-1200-phone.pnbackup"
        val absent = backupPresent("child") { null }
        assertTrue(backupPresent("child") { BackupRow("child", name, "application/octet-stream") })
        for (row in listOf(
            BackupRow("child", name, "vnd.android.document/directory"),
            BackupRow("child", "notes.txt", "text/plain"),
        )) {
            assertTrue(backupPresent("child") { row } == absent)
        }
    }
}

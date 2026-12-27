import com.android.build.api.instrumentation.AsmClassVisitorFactory
import com.android.build.api.instrumentation.ClassContext
import com.android.build.api.instrumentation.ClassData
import com.android.build.api.instrumentation.InstrumentationParameters
import org.objectweb.asm.ClassVisitor
import org.objectweb.asm.Label
import org.objectweb.asm.MethodVisitor
import org.objectweb.asm.Opcodes

// Tauri initializes Jackson and reads plugin settings before the first screen on Android 7.
abstract class JacksonCompat : AsmClassVisitorFactory<InstrumentationParameters.None> {
    override fun isInstrumentable(classData: ClassData) =
        classData.className.startsWith("com.fasterxml.jackson.databind.")

    override fun createClassVisitor(classContext: ClassContext, nextClassVisitor: ClassVisitor) =
        object : ClassVisitor(instrumentationContext.apiVersion.get(), nextClassVisitor) {
            override fun visitMethod(
                access: Int, name: String, descriptor: String, signature: String?, exceptions: Array<out String>?
            ): MethodVisitor {
                return JacksonCalls(api, super.visitMethod(access, name, descriptor, signature, exceptions))
            }
        }
}

private class JacksonCalls(api: Int, next: MethodVisitor) : MethodVisitor(api, next) {
    override fun visitTypeInsn(opcode: Int, type: String) {
        if (opcode != Opcodes.INSTANCEOF || type != "java/lang/BootstrapMethodError") {
            return super.visitTypeInsn(opcode, type)
        }
        // On Android 7 even instanceof throws while Jackson handles optional JavaBeans support.
        onAndroid7(
            fallback = { visitInsn(Opcodes.POP); visitInsn(Opcodes.ICONST_0) },
            original = { super.visitTypeInsn(opcode, type) }
        )
    }

    override fun visitMethodInsn(opcode: Int, owner: String, name: String, descriptor: String, isInterface: Boolean) {
        if (opcode != Opcodes.INVOKEVIRTUAL || name != "getParameterCount" || descriptor != "()I" ||
            (owner != "java/lang/reflect/Constructor" && owner != "java/lang/reflect/Method")) {
            return super.visitMethodInsn(opcode, owner, name, descriptor, isInterface)
        }
        onAndroid7(
            fallback = {
                super.visitMethodInsn(opcode, owner, "getParameterTypes", "()[Ljava/lang/Class;", false)
                visitInsn(Opcodes.ARRAYLENGTH)
            },
            original = { super.visitMethodInsn(opcode, owner, name, descriptor, isInterface) }
        )
    }

    // Both branches consume the same operand and leave one int on the stack.
    private fun onAndroid7(fallback: () -> Unit, original: () -> Unit) {
        val supported = Label()
        val done = Label()
        visitFieldInsn(Opcodes.GETSTATIC, "android/os/Build\$VERSION", "SDK_INT", "I")
        visitIntInsn(Opcodes.BIPUSH, 26)
        visitJumpInsn(Opcodes.IF_ICMPGE, supported)
        fallback()
        visitJumpInsn(Opcodes.GOTO, done)
        visitLabel(supported)
        original()
        visitLabel(done)
    }
}

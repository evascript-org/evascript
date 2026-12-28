package org.evascript.nativeui;

import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.Objects;
import java.util.zip.CRC32;

/** One private record per application. All Activities run in the same process. */
final class CheckpointFile {
    static final String NAME="eva-checkpoint.bin";
    private static final int MAGIC=0x45564350; // EVCP
    private static final Object LOCK=new Object();
    private final Path file,pending;
    private String expected;
    private boolean opened;

    CheckpointFile(File privateDir) throws IOException {
        if (privateDir==null) throw new IOException("Missing private directory");
        file=privateDir.toPath().resolve(NAME);
        pending=file.resolveSibling(NAME+".pending");
    }

    // On disk, empty means no file. Return null for missing, "" for damage,
    // and never allocate a buffer controlled by an unchecked length field.
    private String read() throws IOException {
        try (DataInputStream in=new DataInputStream(Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS))) {
            if (in.readInt()!=MAGIC || in.readUnsignedShort()!=1) return "";
            int size=in.readUnsignedShort();
            if (size==0 || size>WireText.LIMIT) return "";
            int checksum=in.readInt();
            byte[] data=new byte[size];
            in.readFully(data);
            CRC32 crc=new CRC32();
            crc.update(data);
            if (in.read()!=-1 || (int)crc.getValue()!=checksum) return "";
            return WireText.decode(data,size);
        } catch (NoSuchFileException missing) {
            return null;
        } catch (EOFException | CharacterCodingException damaged) {
            return "";
        }
    }

    String open() throws IOException {
        synchronized (LOCK) {
            // An interrupted write is never a committed record.
            Files.deleteIfExists(pending);
            expected=read();
            opened=true;
            return expected;
        }
    }

    boolean replace(String value) throws IOException {
        if (!opened || !WireText.valid(value,false)) throw new IOException("Invalid checkpoint");
        synchronized (LOCK) {
            String current=read();
            String next=value.isEmpty()?null:value;
            if (Objects.equals(current,next)) { expected=next; return true; }
            if (!Objects.equals(current,expected)) return false; // Another Activity saved first.
            if (next==null) {
                Files.deleteIfExists(file);
            } else {
                byte[] data=next.getBytes(StandardCharsets.UTF_8);
                CRC32 crc=new CRC32();
                crc.update(data);
                ByteBuffer record=ByteBuffer.allocate(12+data.length);
                record.putInt(MAGIC).putShort((short)1).putShort((short)data.length)
                    .putInt((int)crc.getValue()).put(data);
                record.flip();
                boolean created=false;
                try {
                    try (FileChannel out=FileChannel.open(pending,StandardOpenOption.CREATE_NEW,
                            StandardOpenOption.WRITE)) {
                        created=true;
                        while (record.hasRemaining()) out.write(record);
                        out.force(true);
                    }
                    // No non-atomic fallback: a failed save leaves the last good file in place.
                    Files.move(pending,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                } finally {
                    if (created) Files.deleteIfExists(pending);
                }
            }
            expected=next;
            return true;
        }
    }
}

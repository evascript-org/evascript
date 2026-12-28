package org.evascript.nativeui;

import java.io.File;
import java.io.IOException;
import java.nio.charset.CharacterCodingException;

/** A session lives with the engine across Activity recreation. Never keep an Activity here. */
final class Checkpoints {
    interface Directory { File get(); }
    private final Directory directory;
    private CheckpointFile storage;
    private String observed;
    private boolean unreadable;
    String notice="";

    Checkpoints(Directory directory) { this.directory=directory; }

    private String connect() throws IOException {
        CheckpointFile file=new CheckpointFile(directory.get());
        String saved=file.open();
        storage=file;
        return saved;
    }

    // Only after the initial frame has returned. No initial empty bind may
    // erase the saved state. The application decides how to parse a restore.
    void open(Engine engine) {
        try {
            observed=engine.checkpoint();
            if (observed==null) return;
            String saved=connect();
            if (saved==null) {
                if (!observed.isEmpty()) {
                    String initial=observed;
                    observed=null;
                    write(initial);
                }
            } else if (saved.isEmpty()) {
                notice="本机存档已损坏，未恢复";
            } else if (engine.restore(saved)>0) {
                // The restored binding may opt out, migrate or clear explicitly.
                observed=saved;
                commit(engine);
            } else {
                notice="应用未接受本机存档，原文件已保留";
            }
        } catch (CharacterCodingException invalid) {
            notice="应用提供的存档无效，未写入";
        } catch (IOException | SecurityException | UnsupportedOperationException failure) {
            unreadable=storage==null;
            notice="无法读取或初始化本机存档";
        }
    }

    void commit(Engine engine) {
        if (unreadable) return; // never overwrite a file that failed to open at launch
        try {
            String next=engine.checkpoint();
            if (next==null) { observed=null; return; }
            if (next.equals(observed)) return;
            if (storage==null) connect();
            write(next);
        } catch (CharacterCodingException invalid) {
            observed=null;
            notice="存档无效或超过 1023 字节，未写入";
        } catch (IOException | SecurityException | UnsupportedOperationException failure) {
            notice="无法保存，原存档已保留";
        }
    }

    private void write(String next) throws IOException {
        if (storage.replace(next)) {
            observed=next;
            notice="";
        } else {
            notice="另一窗口已修改存档，请重新打开应用";
        }
    }
}

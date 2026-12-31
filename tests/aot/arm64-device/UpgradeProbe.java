package org.evascript.nativeui;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import java.io.ByteArrayOutputStream;
import android.os.Bundle;
import android.os.Process;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Locale;

// Runs only inside the randomly named Pocket test package. Do not inspect
// other windows, keyboards, package lists, logcat or shared storage.
public final class UpgradeProbe extends Instrumentation {
    private static native byte[] solve(int machine);
    private String phase, expected;
    private EvaSurface surface;
    private String image;
    private static final String FIRST="买牛奶🥛", SECOND="delete1";
    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        phase=args.getString("phase");
        expected=args.getString("expected");
        start();
    }
    private Engine.Node node(String id) {
        for (Engine.Node n:surface.engine.nodes) if (n!=null && id.equals(n.id)) return n;
        throw new AssertionError();
    }
    private void edit(String s) {
        EditorView editor=(EditorView)surface.children[node("draft").index];
        check(editor.isShown() && editor.isEnabled());
        editor.setText(s);
        editor.flush();
        check(s.equals(node("draft").text));
    }
    private void press(String id) {
        check(surface.children[node(id).index].performClick());
    }
    private void items(int done) {
        check(FIRST.equals(node("task1").text) && SECOND.equals(node("task2").text));
        check(("已完成 "+done+" / 2").equals(node("summary").text));
    }
    private void exercise(EvaActivity activity) throws Exception {
        surface=activity.surface;
        check(surface.running && surface.getWidth()>0 && surface.getHeight()>0);
        // Draw this app's actual ViewGroup only, with no system overlay or other app.
        Bitmap pixels=Bitmap.createBitmap(surface.getWidth(),surface.getHeight(),Bitmap.Config.ARGB_8888);
        try {
            surface.draw(new Canvas(pixels));
            int changed=0;
            for (int y=0;y<pixels.getHeight();y+=8)
                for (int x=0;x<pixels.getWidth();x+=8)
                    if (pixels.getPixel(x,y)!=pixels.getPixel(0,0)) changed++;
            check(changed>20);
            ByteArrayOutputStream png=new ByteArrayOutputStream();
            check(pixels.compress(Bitmap.CompressFormat.PNG,100,png));
            image=digest(png.toByteArray());
        } finally { pixels.recycle(); }
        check(node("draft").text.isEmpty());
        if ("damage".equals(phase)) {
            check(!surface.engine.notice().isEmpty() && "已完成 0 项".equals(node("summary").text));
            return;
        }
        check(surface.engine.notice().isEmpty());
        if ("seed".equals(phase)) {
            check(surface.engine.commits==1 && !node("add").actionable());
            edit(FIRST); press("add"); edit(SECOND); press("add");
            press("check1"); items(1);
        } else {
            check(surface.engine.commits==2);
            items("upgrade".equals(phase)?1:2);
            if ("upgrade".equals(phase)) { press("check2"); items(2); }
        }
        // Pending text must not be restored on the following cold launch.
        edit("未提交");
        check(surface.engine.notice().isEmpty());
    }
    private static byte[] read(Path file) throws Exception {
        check(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS) && Files.size(file)<=1035);
        return Files.readAllBytes(file);
    }
    private static String digest(byte[] bytes) throws Exception {
        StringBuilder out=new StringBuilder();
        for (byte b:MessageDigest.getInstance("SHA-256").digest(bytes))
            out.append(String.format(Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    @Override public void onStart() {
        Bundle result=new Bundle();
        try {
            Context app=getTargetContext();
            String id=app.getPackageName();
            check(id.matches("org\\.eva\\.t[0-9a-f]{24}"));
            check((id+".test").equals(getContext().getPackageName()) && Process.is64Bit());
            check(phase.matches("seed|upgrade|restart|damage"));
            int version=app.getPackageManager().getPackageInfo(id,0).versionCode;
            check(version==("seed".equals(phase)?40000:50000));
            Path file=app.getNoBackupFilesDir().toPath().resolve("eva-checkpoint.bin");
            String before="-";
            if ("seed".equals(phase)) {
                check(Files.notExists(file,LinkOption.NOFOLLOW_LINKS) && "-".equals(expected));
            } else {
                byte[] data=read(file);
                before=digest(data);
                check(before.equals(expected));
                if ("damage".equals(phase)) {
                    data[8]^=1;  // corrupt the test record's CRC, never a user's record
                    Files.write(file,data);
                }
            }
            Intent launch=new Intent(app,EvaActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            final EvaActivity activity=(EvaActivity)startActivitySync(launch);
            waitForIdleSync();
            final boolean[] ok={false};
            runOnMainSync(new Runnable(){
                @Override public void run(){
                    try { exercise(activity); ok[0]=true; }
                    catch (Throwable failed) { ok[0]=false; }
                    finally { activity.finish(); }
                }
            });
            check(ok[0]);
            waitForIdleSync();
            byte[] after=read(file);
            String goal="-";
            if ("upgrade".equals(phase)) {
                System.loadLibrary("evagoal");
                goal=digest(solve(Engine.machine()));
            }
            result.putString("eva",phase+","+version+","+Engine.machine()+","+before+","+
                digest(after)+","+after.length+","+goal+","+image);
            finish(Activity.RESULT_OK,result);
        } catch (Throwable failure) {
            result.putString("eva","failed");
            finish(Activity.RESULT_CANCELED,result);
        }
    }
}

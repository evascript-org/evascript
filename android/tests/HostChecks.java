package org.evascript.nativeui;

import java.io.IOException;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Objects;

/** Tests the actual JVM/JNI host. Only the files case runs without a native library. */
public final class HostChecks {
    private static int checks;
    private static Path root;
    private static final String MILK="买牛奶🥛";
    private static final String LIMIT=repeat('中',341);
    private static String repeat(char c,int count) {
        char[] a=new char[count];
        Arrays.fill(a,c);
        return new String(a);
    }
    private static void require(boolean v,String label) {
        if (!v) throw new AssertionError("Failed: "+label);
        checks++;
    }
    private static void equal(Object actual,Object expected,String label) {
        require(Objects.equals(actual,expected),label+" ["+actual+" vs "+expected+"]");
    }
    private static CheckpointFile file() throws IOException { return new CheckpointFile(root.toFile()); }
    private static Path path() { return root.resolve(CheckpointFile.NAME); }
    private static void files() throws Exception {
        String emoji=repeat('a',1019)+"🥛";
        for (String s:new String[]{"","e\u0301","买牛奶🥛",emoji,LIMIT}) {
            require(WireText.valid(s,true),"valid text");
            byte[] utf8=s.getBytes(StandardCharsets.UTF_8);
            equal(WireText.decode(utf8,utf8.length),s,"lossless wire round trip");
        }
        for (String s:new String[]{LIMIT+"1","中\0日","\n","\r","\ud800","\udc00","a\ud800b",emoji+"x"})
            require(!WireText.valid(s,true),"invalid edit");
        require(WireText.valid("A\nB\r\nC",false),"multiline checkpoint");
        require(!WireText.valid("\0",false),"no zero in checkpoint");
        for (byte[] bytes:new byte[][]{{0},{(byte)0xc0,(byte)0x80},{(byte)0x80},
                {(byte)0xf0,(byte)0x9f},{(byte)0xed,(byte)0xa0,(byte)0x80},new byte[1024]}) {
            try { WireText.decode(bytes,bytes.length); throw new AssertionError("Decoded invalid UTF-8"); }
            catch (CharacterCodingException ok) { checks++; }
        }
        require(WireText.allows("a中",1,2,LIMIT,3,4),"replace selected character");
        require(!WireText.allows("🥛",0,2,LIMIT,3,4),"no partial oversized paste");
        require(!WireText.allows("",0,0,"a🥛",1,2),"no half surrogate deletion");
        require(WireText.allows("",0,0,LIMIT,0,341),"clear selection");
        CheckpointFile a=file(),b=file();
        equal(a.open(),null,"absent");
        require(!Files.exists(path()),"read of empty store creates no file");
        require(a.replace(LIMIT),"store all bytes");
        equal(Files.size(path()),1035L,"bounded container");
        equal(b.open(),LIMIT,"read multibyte");
        String record="猫\n牛奶🥛";
        require(a.replace(record),"atomic replacement");
        require(!b.replace("stale"),"reject stale sibling");
        equal(file().open(),record,"preserved newer data");
        byte[] good=Files.readAllBytes(path());
        for (String value:new String[]{LIMIT+"字","a\0b","\ud800"}) {
            try { a.replace(value); throw new AssertionError("Invalid checkpoint accepted"); }
            catch (IOException ok) { checks++; }
            require(Arrays.equals(good,Files.readAllBytes(path())),"invalid input preserves old record");
        }
        Path pending=path().resolveSibling(CheckpointFile.NAME+".pending");
        Files.write(pending,new byte[]{1,2,3});
        try { a.replace("not committed"); throw new AssertionError("Unexpected overwrite"); }
        catch (IOException ok) { checks++; }
        equal(file().open(),record,"recover only last committed record");
        require(!Files.exists(pending),"abandoned write removed");
        byte[] corrupt=good.clone();
        corrupt[corrupt.length-1]^=1;
        byte[] version=good.clone();
        version[5]=2;
        for (byte[] bad:new byte[][]{new byte[0],new byte[1],Arrays.copyOf(good,good.length-1),
                Arrays.copyOf(good,good.length+1),corrupt,version,new byte[4096]}) {
            Files.write(path(),bad);
            equal(file().open(),"","detect damaged record");
            require(Arrays.equals(bad,Files.readAllBytes(path())),"no write on corrupt read");
        }
        CheckpointFile repair=file();
        repair.open();
        require(repair.replace("ok") && repair.replace(""),"explicit repair and erase");
        require(!Files.exists(path()),"erased");
        EventClock clock=new EventClock();
        clock.frame(0,650,false);
        clock.resume(100);
        clock.pause(400);
        require(!clock.consume(9000),"background freezes clock");
        clock.resume(10000);
        require(!clock.consume(10349) && clock.consume(10350),"foreground resumes remainder");
    }

    private static Engine launch() {
        Engine e=new Engine(new Checkpoints(()->root.toFile()));
        require(e.start()==0 && e.last!=null,"initial frame: "+e.notice());
        return e;
    }
    private static Engine.Node node(Engine e,String id) {
        for (Engine.Node n:e.nodes) if (n!=null && id.equals(n.id)) return n;
        throw new AssertionError("No node for "+id);
    }
    private static void click(Engine e,String id) {
        Engine.Node n=node(e,id);
        require(n.actionable() && e.click(n.index)>0,"click "+id);
    }
    private static void edit(Engine e,String value) {
        Engine.Node n=node(e,"draft");
        require(n.editable() && e.edit(n.index,value)>0,"edit draft");
        equal(node(e,"draft").text,value,"bound draft");
    }
    private static void counter() throws Exception {
        Files.write(path(),new byte[]{0,1,2,3});
        try (Engine e=new Engine(new Checkpoints(()->{ throw new AssertionError("Storage accessed on opt out"); }))) {
            require(e.start()==0 && e.commits==1,"start legacy app");
            equal(e.checkpoint(),null,"no opt-in");
            require(!e.last.copy.isEmpty(),"non-empty copy without persistence");
            equal(e.restore("ignored"),0,"ignore restore");
            click(e,"more");
            equal(node(e,"value").text,"1","counter");
            equal(e.edit(node(e,"more").index,"wrong"),0,"not an editor");
            require(Arrays.equals(Files.readAllBytes(path()),new byte[]{0,1,2,3}),"legacy file untouched");
        }
    }
    private static void input() throws Exception {
        try (Engine e=launch()) {
            int i=node(e,"name").index;
            equal(node(e,"name").kind,4,"native input kind");
            equal(node(e,"name").action,"名字","native input hint");
            equal(e.checkpoint(),"","opt in to empty record");
            require(!Files.exists(path()),"copy excluded");
            int before=e.commits;
            for (int j:new int[]{-1,4096,node(e,"locked").index,node(e,"hidden").index,node(e,"clear").index})
                equal(e.edit(j,"ignore"),0,"ineligible edit");
            for (String s:new String[]{"\r","\n","\0","\ud800",LIMIT+"x"})
                equal(e.edit(i,s),-1,"malformed edit");
            equal(e.commits,before,"no events for invalid input");
            require(e.edit(i,LIMIT)>0,"exactly 1023 bytes");
            equal(file().open(),LIMIT,"long input stored");
            require(e.edit(i,"")>0 && !Files.exists(path()),"empty edit");
            require(e.edit(i,MILK)>0 && e.edit(i,"reject")>0,"model refusal");
            equal(node(e,"name").text,MILK,"refused value must echo binding");
            equal(file().open(),MILK,"rejected input not stored");
            require(e.edit(i,"normalize")>0,"normalized edit");
            equal(node(e,"name").text,"已纠正","echo corrected value");
            equal(file().open(),"corrected","checkpoint distinct from input and copy");
            click(e,"lines");
            equal(file().open(),"甲\n乙🥛","multiline");
            click(e,"invalid");
            require(!e.notice().isEmpty(),"invalid checkpoint reported");
            equal(file().open(),"甲\n乙🥛","invalid checkpoint kept old file");
            click(e,"off");
            equal(e.checkpoint(),null,"nil opts out");
            equal(file().open(),"甲\n乙🥛","nil preserved old file");
        }
        try (Engine a=launch(); Engine b=launch()) {
            equal(a.commits,2,"first frame then exactly one restore");
            equal(node(a,"name").text,"restored","application handled restore");
            equal(a.checkpoint(),"甲\n乙🥛","multiline restore");
            require(a.edit(node(a,"name").index,"first")>0,"first writer");
            require(b.edit(node(b,"name").index,"second")>0,"independent state");
            equal(node(a,"name").text,"first","separate engine");
            equal(node(b,"name").text,"second","second engine");
            require(!b.notice().isEmpty(),"conflict visible");
            equal(file().open(),"first","stale instance cannot overwrite");
            click(a,"clear");
            require(!Files.exists(path()),"empty checkpoint clears");
        }
        CheckpointFile old=file();
        old.open();
        require(old.replace("old-v1"),"seed migration");
        try (Engine e=launch()) {
            equal(node(e,"name").text,"migrated","migrated binding");
            equal(file().open(),"new-v2","explicit checkpoint migration");
        }
        final int[] attempts={0};
        try (Engine e=new Engine(new Checkpoints(()->++attempts[0]==1 ? null : root.toFile()))) {
            require(e.start()==0 && !e.notice().isEmpty(),"read failure is visible");
            require(e.edit(node(e,"name").index,"stale")>0,"still editable after read failure");
            equal(file().open(),"new-v2","no clobber after failed read");
        }
        old.open();
        require(old.replace("erase"),"seed explicit erase");
        try (Engine e=launch()) {
            require(e.commits==2 && !Files.exists(path()),"clear on explicit restore result");
        }
        try (Engine e=new Engine()) {
            final int[] count={0};
            e.attach((owner,frame)->{
                try { owner.tick(); throw new AssertionError("Reentry accepted"); }
                catch (IllegalStateException ok) { count[0]++; }
            });
            require(e.start()==0 && e.edit(node(e,"name").index,MILK)>0,"frame callback guard");
            equal(count[0],2,"one callback per delivered frame");
        }
    }

    private static void pocket(String step) throws Exception {
        if (step.equals("damage")) {
            byte[] broken={1,2,3};
            Files.write(path(),broken);
            try (Engine e=launch()) {
                require(!e.notice().isEmpty() && e.commits==1,"damaged envelope withheld");
                edit(e,MILK);
                require(Arrays.equals(broken,Files.readAllBytes(path())),"draft preserves corrupt original");
            }
            CheckpointFile old=file();
            old.open();
            require(old.replace("future-version\n0text"),"seed unknown application version");
            byte[] stale=Files.readAllBytes(path());
            try (Engine e=launch()) {
                require(e.commits==2 && node(e,"status").text.contains("存档"),"app rejected unknown format");
                equal(e.checkpoint(),null,"app paused saving");
                edit(e,MILK);
                require(Arrays.equals(stale,Files.readAllBytes(path())),"unknown document protected");
                click(e,"add");
                equal(e.checkpoint(),file().open(),"explicit commit repairs storage");
            }
            return;
        }
        try (Engine e=launch()) {
            equal(node(e,"draft").kind,4,"pocket input");
            equal(node(e,"draft").text,"","no draft recovered");
            if (step.equals("draft")) {
                require(!node(e,"add").actionable(),"empty add disabled");
                edit(e,MILK);
                require(!Files.exists(path()),"uncommitted draft");
            } else if (step.equals("add")) {
                equal(e.commits,1,"no restore for draft");
                edit(e,MILK);
                click(e,"add");
                equal(node(e,"draft").text,"","add resets editor");
                equal(node(e,"task1").text,MILK,"first row");
                edit(e,"delete1");
                click(e,"add");
                equal(node(e,"task2").text,"delete1","data never becomes a command");
                click(e,"check1");
                click(e,"check1");
                equal(node(e,"summary").text,"已完成 0 / 2","toggle off");
                click(e,"check1");
                equal(node(e,"summary").text,"已完成 1 / 2","toggle on");
                equal(e.checkpoint(),file().open(),"persist two rows");
            } else if (step.equals("restart")) {
                equal(e.commits,2,"disk restore in new JVM");
                equal(node(e,"task1").text,MILK,"UTF-8 after restart");
                equal(node(e,"task2").text,"delete1","second row");
                equal(node(e,"summary").text,"已完成 1 / 2","restored check");
                click(e,"task1");
                equal(node(e,"draft").text,MILK,"edit existing");
                String amended="买牛奶和面包🥖";
                edit(e,amended);
                click(e,"add");
                click(e,"task1");
                edit(e,"cancel me");
                click(e,"cancel");
                equal(node(e,"task1").text,amended,"cancel and rebind");
                equal(node(e,"summary").text,"已完成 1 / 2","save keeps completion");
                click(e,"delete1");
                equal(node(e,"task1").text,"delete1","delete moves rows");
                click(e,"undo");
                equal(node(e,"task1").text,amended,"undo restores position");
                equal(node(e,"summary").text,"已完成 1 / 2","undo restores completion");
                byte[] saved=Files.readAllBytes(path());
                edit(e,LIMIT);
                require(!node(e,"add").actionable(),"checkpoint capacity");
                require(Arrays.equals(saved,Files.readAllBytes(path())),"long draft leaves saved items intact");
                click(e,"cancel");
                for (String row:new String[]{"三","四","五"}) { edit(e,row); click(e,"add"); }
                saved=Files.readAllBytes(path());
                edit(e,"六");
                require(!node(e,"add").actionable(),"sixth item disabled");
                require(Arrays.equals(saved,Files.readAllBytes(path())),"sixth item not stored");
                click(e,"delete5");
                click(e,"add");
                equal(node(e,"task5").text,"六","add after slot freed");
                for(int i=0;i<5;i++) click(e,"delete1");
                require(!Files.exists(path()),"clear last item");
            } else if (step.equals("empty")) {
                equal(e.commits,1,"no file after clear");
                require(!node(e,"undo").visible(),"no undo after restart");
                equal(e.checkpoint(),"","empty checkpoint after restart");
                for (int i=1;i<=5;i++)
                    require(!node(e,"task"+i).actionable() && !node(e,"delete"+i).actionable(),
                        "empty slot after restart "+i);
            } else throw new IllegalArgumentException(step);
        }
    }

    public static void main(String[] args) throws Exception {
        String test=args[0];
        root=Files.createDirectories(Paths.get(args[1],"private"));
        if (test.equals("files")) files();
        else {
            equal(Engine.machine(),0x8664,"Windows JNI");
            if (test.equals("input")) input();
            else if (test.equals("counter") || test.equals("legacy")) counter();
            else pocket(test);
        }
        System.out.println("{\"passed\":true,\"test\":\""+test+"\",\"checks\":"+checks+"}");
    }
}

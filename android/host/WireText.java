package org.evascript.nativeui;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;

/** Standard UTF-8, never JNI modified UTF-8 or lossy UTF-16 conversion. */
final class WireText {
    static final int LIMIT=1023;
    private WireText() {}

    static boolean valid(CharSequence text,boolean singleLine) {
        if (text==null || text.length()>LIMIT) return false;
        int bytes=0;
        for (int i=0;i<text.length();i++) {
            char c=text.charAt(i);
            if (c==0 || (singleLine && (c=='\n' || c=='\r'))) return false;
            if (c<0x80) bytes++;
            else if (c<0x800) bytes+=2;
            else if (Character.isHighSurrogate(c)) {
                if (++i==text.length() || !Character.isLowSurrogate(text.charAt(i))) return false;
                bytes+=4;
            } else if (Character.isLowSurrogate(c)) return false;
            else bytes+=3;
            if (bytes>LIMIT) return false;
        }
        return true;
    }

    static boolean allows(CharSequence src,int start,int end,CharSequence old,int left,int right) {
        if (old.length()-(right-left)>LIMIT-(end-start)) return false;
        return valid(new StringBuilder().append(old,0,left).append(src,start,end)
            .append(old,right,old.length()),true);
    }

    static String decode(byte[] data,int length) throws CharacterCodingException {
        if (length<0 || length>LIMIT || length>data.length) throw new CharacterCodingException();
        String s=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data,0,length)).toString();
        if (s.indexOf(0)>=0) throw new CharacterCodingException();
        return s;
    }
}

package com.you.lyricdock;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// assets/roman.js again, for the car (CarService), where the page is usually not running: Settings -> Romanization must
// do the same there. tests/car.test.mjs compares the two, so a change over there has to be made here too. Letters are
// written as u-codes: the build on Windows reads sources in its own character set.
final class Roman {
    private static final int DEVA = 0x0900, GURU = 0x0a00, VIRAMA = 0x4d, NUK = 0x3c;
    private static final Map<String, String> CONS = table(
            "15 k|16 kh|17 g|18 gh|19 ng|1a ch|1b chh|1c j|1d jh|1e nj|1f t|20 th|"
            + "21 d|22 dh|23 n|24 t|25 th|26 d|27 dh|28 n|29 n|2a p|2b ph|2c b|2d bh|"
            + "2e m|2f y|30 r|31 r|32 l|33 l|34 l|35 v|36 sh|37 sh|38 s|39 h|58 q|"
            + "59 kh|5a gh|5b z|5c r|5d rh|5e f|5f y"),
            VOW = table(
            "5 a|6 aa|7 i|8 ee|9 u|a oo|b ri|d e|e e|f e|10 ai|11 o|12 o|13 o|14 au"),
            MATRA = table(
            "3e aa|3f i|40 ee|41 u|42 oo|43 ri|45 e|46 e|47 e|48 ai|49 o|4a o|4b o|"
            + "4c au"),
            NUKTA = table(
            "k q|g gh|j z|ph f|d r|dh rh|s sh"),
            WORDS = table(
            "\u062f\u0644 dil|\u0645\u06cc\u06ba main|\u0645\u06cc\u0631\u0627 mera|\u0645\u06cc\u0631\u06cc meri|\u0645\u06cc\u0631\u06d2 mere|\u062a\u06cc\u0631\u0627 tera|\u062a\u06cc\u0631\u06cc teri|"
            + "\u062a\u06cc\u0631\u06d2 tere|\u062a\u0648 tu|\u062a\u0645 tum|\u06c1\u06d2 hai|\u06c1\u06cc\u06ba hain|\u06c1\u0648 ho|\u06a9\u06cc ki|\u06a9\u0627 ka|\u06a9\u06d2 ke|\u06a9\u0648 ko|"
            + "\u0646\u06c1 na|\u0646\u06c1\u06cc\u06ba nahin|\u0633\u0627\u062a\u06be saath|\u067e\u06cc\u0627\u0631 pyaar|\u0639\u0634\u0642 ishq|\u06cc\u0627\u0631 yaar|\u062c\u0627\u0646 jaan|"
            + "\u0631\u0628 rab|\u0633\u062c\u0646 sajan|\u0645\u062d\u0628\u062a mohabbat|\u0632\u0646\u062f\u06af\u06cc zindagi|\u0622\u062c aaj|\u06a9\u0644 kal|\u0627\u0628 ab|\u062c\u0628 jab|"
            + "\u062a\u0628 tab|\u0633\u0628 sab|\u06a9\u0686\u06be kuch|\u06a9\u06cc\u0627 kya|\u06a9\u06cc\u0648\u06ba kyun|\u06a9\u06c1\u0627\u06ba kahan|\u06cc\u06c1 ye|\u0648\u06c1 woh|"
            + "\u0627\u0648\u0631 aur|\u0628\u06be\u06cc bhi|\u06c1\u06cc hi|\u062f\u06d2 de|\u062f\u0627 da|\u062f\u06cc di|\u0646\u0648\u06ba nu|\u0648\u0686 vich|\u0646\u0627\u0644 naal|\u062a\u06d2 te|"
            + "\u0633\u06cc si|\u0645\u0627\u06c1\u06cc mahi|\u0688\u06be\u0648\u0644\u0627 dhola|\u06c1\u06cc\u0631 heer|\u0627\u06a9\u06be\u0627\u06ba akhan|\u06cc\u0627\u062f yaad|\u062f\u0646\u06cc\u0627 duniya|"
            + "\u062e\u062f\u0627 khuda|\u0645\u0648\u0644\u0627 maula|\u0627\u0644\u0644\u06c1 Allah|\u0646\u06cc ni|\u0648\u06d2 ve|\u06a9\u0631 kar|\u0633\u0648\u06c1\u0646\u0627 sohna|"
            + "\u0633\u0648\u06c1\u0646\u06cc sohni|\u062f\u06cc\u0627\u06ba diyan|\u062c\u062f jad|\u062a\u06cc\u0646\u0648\u06ba tainu|\u0645\u06cc\u0646\u0648\u06ba mainu|\u0627\u0633\u06cc asi|\u062a\u0633\u06cc tusi|"
            + "\u06c1\u0646 hun|\u06a9\u062f\u06cc kadi|\u063a\u0645 gham|\u0631\u0627\u062a raat|\u062f\u0646 din|\u0622\u0646\u06a9\u06be\u06cc\u06ba aankhen|\u0686\u0627\u0646\u062f chaand|"
            + "\u062f\u0644_\u062f\u0627 dil da|\u0633\u0646\u0648 suno|\u06c1\u0645 hum|\u0645\u062c\u06be\u06d2 mujhe|\u062a\u062c\u06be\u06d2 tujhe|\u0645\u062c\u06be mujh|\u062a\u062c\u06be tujh|"
            + "\u067e\u0631 par|\u0633\u06d2 se|\u0628\u0646 bin|\u062c\u0627 ja|\u0622 aa|\u06af\u06cc\u0627 gaya|\u06af\u0626\u06cc gayi|\u0631\u06c1\u0627 raha|\u0631\u06c1\u06cc rahi|"
            + "\u062a\u06be\u0627 tha|\u062a\u06be\u06cc thi|\u0686\u0646 chann|\u0648\u06cc\u06a9\u06be vekh|\u06a9\u0691\u06cc kudi|\u0645\u0646\u0688\u0627 munda|\u0644\u0648\u06a9\u0627\u06ba lokan|"
            + "\u0627\u06a9\u06be\u06cc\u0627\u06ba akhiyan|\u0627\u06cc\u06c1\u06c1 eh|\u0627\u0648\u06c1 oh|\u062c\u0646\u06c1\u0627\u06ba jinhan|\u0633\u0627\u0646\u0648\u06ba saanu"),
            UCONS = table(
            "\u0628 b|\u067e p|\u062a t|\u0679 t|\u062b s|\u062c j|\u0686 ch|\u062d h|\u062e kh|\u062f d|\u0688 d|\u0630 z|\u0631 r|\u0691 r|\u0632 z|\u0698 zh|\u0633 s|"
            + "\u0634 sh|\u0635 s|\u0636 z|\u0637 t|\u0638 z|\u063a gh|\u0641 f|\u0642 q|\u06a9 k|\u0643 k|\u06af g|\u0644 l|\u0645 m|\u0646 n|\u06c1 h|\u0647 h|\u06c2 h|"
            + "\u0629 h"),
            UNASP = table(
            "\u0a16 \u0a15|\u0a18 \u0a17|\u0a1b \u0a1a|\u0a1d \u0a1c|\u0a20 \u0a1f|\u0a22 \u0a21|\u0a25 \u0a24|\u0a27 \u0a26|\u0a2b \u0a2a|\u0a2d \u0a2c");
    private static final String PERSO = "[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]",
            ALIF = "\u0627", MADDA = "\u0622", HEH = "\u06be";
    private static final Pattern HAS_DEVA = Pattern.compile("[\u0900-\u097f]"),
            ARABIC = Pattern.compile(PERSO),
            ARABIC_RUN = Pattern.compile(PERSO + "+"),
            BRAHMIC = Pattern.compile("[\u0900-\u0d7f]"),
            OTHER_RUN = Pattern.compile("[\u0980-\u09ff\u0a80-\u0d7f]+"),
            TWO_RUN = Pattern.compile("[\u0900-\u097f\u0a00-\u0a7f]+"),
            NOT_DEVA_RUN = Pattern.compile("[\u0980-\u0d7f]+"),
            NOT_GURU_RUN = Pattern.compile("[\u0900-\u09ff\u0a80-\u0d7f]+"),
            ADDAK = Pattern.compile("\u0a71([\u0a15-\u0a39\u0a59-\u0a5e])");
    private static final int WORD = 0, URDU = 1, TO_DEVA = 2, TO_GURU = 3;

    private Roman() {
    }

    private static Map<String, String> table(String s) {
        Map<String, String> m = new HashMap<String, String>();
        for (String x : s.split("\\|")) {
            int i = x.indexOf(' ');
            m.put(x.substring(0, i), x.substring(i + 1));
        }
        return m;
    }

    // A whole line as Settings -> Romanization has it (lyrics.js mode / pick): smart, always, off, deva, guru.
    static String line(String s, String mode) {
        if ("deva".equals(mode) || "guru".equals(mode)) return toScript(s, mode);
        if ("off".equals(mode) || (!"always".equals(mode) && HAS_DEVA.matcher(s).find())) return s;
        return translit(s);
    }

    // Whether that means Latin letters for this line: a source's own romanization is used then.
    static boolean latin(String s, String mode) {
        return !mode.matches("deva|guru|off") && ("always".equals(mode) || !HAS_DEVA.matcher(s).find());
    }

    static String translit(String text) {
        if (!BRAHMIC.matcher(text).find() && !ARABIC.matcher(text).find()) return text;
        String out = each(TWO_RUN, each(OTHER_RUN, text, TO_DEVA), WORD);
        if (ARABIC.matcher(out).find())
            out = each(ARABIC_RUN, out, URDU).replace('\u06d4', '.').replace('\u060c', ',').replace('\u061f', '?');
        return out.isEmpty() ? out : out.substring(0, 1).toUpperCase(java.util.Locale.ROOT) + out.substring(1);
    }

    static String toScript(String text, String target) {
        if (!BRAHMIC.matcher(text).find()) return text;
        return "guru".equals(target) ? each(NOT_GURU_RUN, text, TO_GURU) : each(NOT_DEVA_RUN, text, TO_DEVA);
    }

    private static String each(Pattern run, String text, int how) {
        Matcher m = run.matcher(text);
        StringBuffer b = new StringBuffer();
        while (m.find()) {
            String w = m.group();
            m.appendReplacement(
                    b,
                    Matcher.quoteReplacement(
                            how == WORD ? word(w) : how == URDU ? urdu(w) : how == TO_DEVA ? deva(w) : guru(w)));
        }
        return m.appendTail(b).toString();
    }

    private static List<RomanUnit> units(String w) {
        List<RomanUnit> out = new ArrayList<RomanUnit>();
        boolean gem = false;
        for (int i = 0; i < w.length(); i++) {
            char ch = w.charAt(i);
            RomanUnit last = out.isEmpty() ? null : out.get(out.size() - 1);
            boolean guru = ch >= GURU && ch < GURU + 0x80;
            if (!guru && !(ch >= DEVA && ch < DEVA + 0x80)) {
                out.add(new RomanUnit(null, String.valueOf(ch)));
                continue;
            }
            int o = ch - (guru ? GURU : DEVA);
            String k = Integer.toHexString(o);
            if (CONS.containsKey(k)) {
                RomanUnit u = new RomanUnit(CONS.get(k), null);
                u.gem = gem;
                gem = false;
                out.add(u);
            } else if (VOW.containsKey(k)) {
                RomanUnit u = new RomanUnit(null, VOW.get(k));
                u.vowel = true;
                out.add(u);
            } else if (guru && (o == 0x72 || o == 0x73)) {
                RomanUnit u = new RomanUnit(null, o == 0x73 ? "u" : "i");
                u.vowel = u.bearer = true;
                out.add(u);
            } else if (MATRA.containsKey(k)) {
                String v = MATRA.get(k);
                if (last != null && last.bearer) {
                    last.x = v;
                    last.bearer = false;
                } else if (last != null && last.c != null) last.v = v;
                else {
                    RomanUnit u = new RomanUnit(null, v);
                    u.vowel = true;
                    out.add(u);
                }
            } else if (o == VIRAMA && last != null && last.c != null) last.v = "";
            else if (o == NUK && last != null && last.c != null) {
                if (NUKTA.containsKey(last.c)) last.c = NUKTA.get(last.c);
            } else if (o == 1 || o == 2 || (guru && o == 0x70)) {
                if (last == null) out.add(new RomanUnit(null, "n"));
                else {
                    if (last.c != null && last.v == null) last.v = "a"; // a nasal sign makes the vowel audible
                    last.nasal = true;
                }
            } else if (guru && o == 0x71) gem = true;
            else if (o == 3) out.add(new RomanUnit(null, "h"));
            else if (guru && o == 0x74) out.add(new RomanUnit(null, "ik onkar"));
            else if (o == 0x64 || o == 0x65) out.add(new RomanUnit(null, "."));
            else if (o >= 0x66 && o <= 0x6f) out.add(new RomanUnit(null, String.valueOf(o - 0x66)));
        }
        return out;
    }

    private static String word(String w) {
        List<RomanUnit> u = units(w);
        int n = u.size();
        for (int i = 0; i < n; i++) { // which unwritten a's are silent
            RomanUnit x = u.get(i), prev = i > 0 ? u.get(i - 1) : null, next = i + 1 < n ? u.get(i + 1) : null;
            if (x.c == null || x.v != null) continue;
            boolean end = next == null || (next.c == null && !next.vowel),
                    voiced = next != null && next.c != null && (next.v != null || i + 2 >= n),
                    sounds = prev != null && (prev.vowel || (prev.c != null && !"".equals(prev.v)));
            x.v = end || (sounds && !prev.nasal && voiced) ? "" : "a";
        }
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < n; i++) {
            RomanUnit x = u.get(i);
            if (x.c == null) {
                s.append(x.x).append(x.nasal ? "n" : "");
                continue;
            }
            boolean end = i == n - 1;
            String v = x.v;
            if (end && "ee".equals(v)) v = "i";
            if (end && "aa".equals(v)) v = "a";
            if (x.gem) s.append(x.c.charAt(0));
            s.append(x.c);
            if (end && x.nasal && "oo".equals(v)) s.append('u');
            else s.append(v).append(x.nasal ? "n" : "");
        }
        return s.toString();
    }

    private static String urdu(String w) {
        if (WORDS.containsKey(w)) return WORDS.get(w);
        StringBuilder s = new StringBuilder();
        int n = w.length();
        boolean lead = true; // nothing but vowel marks so far
        for (int i = 0; i < n; i++) {
            String c = w.substring(i, i + 1), prev = i > 0 ? w.substring(i - 1, i) : "", next = i + 1 < n ? w.substring(i + 1, i + 2) : "";
            char ch = w.charAt(i);
            boolean first = i == 0, last = i == n - 1, led = lead;
            if (ch < 0x64b || ch > 0x65f) lead = false;
            if (c.equals(MADDA)) s.append("aa");
            else if (c.equals(ALIF)) s.append(first || last ? "a" : "aa");
            else if (ch == 0x639) s.append(first ? "a" : "");
            else if (ch == 0x648)
                s.append(
                        first ? "v"
                                : prev.equals(ALIF) || prev.equals(MADDA) ? "o"
                                : !next.isEmpty() && !"\u0627\u0648\u06cc".contains(next) ? "o" : "u");
            else if (ch == 0x6cc || ch == 0x64a || ch == 0x649) s.append(first ? "y" : last ? "i" : "ee");
            else if (ch == 0x6d2 || ch == 0x6d3) s.append('e');
            else if (ch == 0x626) s.append('i');
            else if (ch == 0x6ba) s.append('n');
            else if (c.equals(HEH)) s.append('h');
            else if (ch == 0x651) {
                if (s.length() > 0) s.append(s.charAt(s.length() - 1));
            } else if (ch == 0x64e) s.append('a');
            else if (ch == 0x650) s.append('i');
            else if (ch == 0x64f) s.append('u');
            else if (ch == 0x621 || ch == 0x654 || ch == 0x670 || (ch >= 0x64b && ch <= 0x65f)) continue;
            else if (UCONS.containsKey(c)) {
                s.append((ch == 0x6c1 || ch == 0x647) && last && i > 0 ? "a" : UCONS.get(c));
                String then = !next.equals(HEH) ? next : i + 2 < n ? w.substring(i + 2, i + 3) : "";
                if (led && UCONS.containsKey(then) && !next.equals("\u0651")) { // its short vowel is not written
                    if (next.equals(HEH)) {
                        s.append('h');
                        i++;
                    }
                    s.append('a');
                }
            } else s.append(c);
        }
        return s.toString();
    }

    private static String deva(String w) {
        w = w.replace("\u0a72\u0a3f", "\u0907").replace("\u0a72\u0a40", "\u0908").replace("\u0a72\u0a47", "\u090f")
                .replace("\u0a72", "\u0907").replace("\u0a73\u0a41", "\u0909").replace("\u0a73\u0a42", "\u090a")
                .replace("\u0a73\u0a4b", "\u0913").replace("\u0a73", "\u0909");
        Matcher m = ADDAK.matcher(w);
        StringBuffer b = new StringBuffer();
        while (m.find()) {
            String c = m.group(1), plain = UNASP.containsKey(c) ? UNASP.get(c) : c;
            m.appendReplacement(b, plain + "\u0a4d" + c);
        }
        w = m.appendTail(b).toString().replace("\u0a71", "").replace('\u0a70', '\u0902').replace('\u0a02', '\u0902');
        return shift(w, -1, DEVA);
    }

    private static String guru(String w) {
        w = deva(w).replace("\u0943", "\u0a4d\u0a30\u0a3f").replace("\u090b", "\u0a30\u0a3f").replace("\u0937", "\u0a38\u0a3c")
                .replace('\u0902', '\u0a02').replace('\u0901', '\u0a02')
                .replaceAll("\u094d(?![\u0930\u0935\u0939\u092f])", "")
                .replace('\u0949', '\u0a4b').replace('\u0911', '\u0a13');
        return shift(w, DEVA, GURU);
    }

    private static String shift(String s, int from, int to) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            int base = c >= 0x0900 && c <= 0x0d7f ? c & ~0x7f : -1;
            if ((base != from && from != -1) || base < 0 || base == to) b.append(c);
            else {
                char t = (char) (to + (c - base));
                b.append(Character.getType(t) == Character.UNASSIGNED ? c : t);
            }
        }
        return b.toString();
    }
}

// One sound of a word: a consonant c with its vowel v (null: the unwritten a, "": none), or the text x.
final class RomanUnit {
    String c, v, x;
    boolean gem, nasal, vowel, bearer;

    RomanUnit(String c, String x) {
        this.c = c;
        this.x = x;
    }
}

import { describe, expect, test } from 'vitest';
import {
    evaluateAssCueOpacity,
    evaluateAssCuePosition,
    evaluateAssSpanStyle,
    findActiveAssCues,
    parseAssSubtitles,
    tokenizeAssTags,
    type AssSpan
} from '../assParser';

/**
 * Assert that a test value is defined and return it with narrowed type.
 * @param value - Value expected to be defined.
 * @returns Non-undefined value.
 */
function requireDefined<T>(value: T | undefined): T {
    if (value === undefined) {
        throw new Error('Expected test value to be defined');
    }

    return value;
}

describe('tokenizeAssTags', () => {
    test('balances nested parentheses so \\t(...) stays intact without leaking inner tags', () => {
        expect(tokenizeAssTags('inline comment only')).toEqual([]);
        expect(
            tokenizeAssTags(
                'leading comment \\pos(100,200)\\t(0,500,\\alpha&HFF&\\clip(1,2,3,4))\\b1\\\\'
            )
        ).toEqual([
            'pos(100,200)',
            't(0,500,\\alpha&HFF&\\clip(1,2,3,4))',
            'b1'
        ]);
        expect(tokenizeAssTags('\\fnTimes New Roman)\\i1')).toEqual([
            'fnTimes New Roman)',
            'i1'
        ]);
    });
});

describe('parseAssSubtitles', () => {
    test('parses [Script Info] layout flags, [V4+ Styles], &HAABBGGRR colors, and [Events] while preserving commas', () => {
        const script = [
            '\uFEFF[Script Info]',
            '; Leading comment',
            '!: Meta comment',
            'Title: Demo',
            'PlayResX: 1920',
            'PlayResY: 1080',
            'WrapStyle: 2',
            'WrapStyle: 99',
            'ScaledBorderAndShadow: no',
            'ScaledBorderAndShadow: maybe',
            'MalformedLineWithoutColon',
            '',
            '[Aegisub Project Garbage]',
            'Last Style Storage: Default',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
            'Style: Default, Roboto, 54, &H00FFFFFF, &H0000FFFF, &H800000FF, &HFF00FF00, -1, 1, 1, 1, 110, 95, 1.5, -12, 8, 40, 50, 60, 3, 2.5, 1',
            'Style: Boxed, , 0, invalidColor, , &H00FF00, &H00000000, 0, , nope, 0, 100, 100, 0, 0, 99, , -5, abc, 1, 0, 3',
            'Style: , Arial, 20, &H00FFFFFF, &H0000FFFF, &H00000000, &H00000000, 0, 0, 0, 0, 100, 100, 0, 0, 2, 10, 10, 10, 1, 1, 1',
            '',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 2,0:00:01.50,0:00:04.25,Default,,0,0,0,,Hello, world, how are you?',
            'Dialogue: 0,0:00:02.00,0:00:05.00,*Boxed,,100,120,80,,Override margins, keep, commas',
            'Dialogue: 1,0:01:02.125,0:01:05.5,,Speaker,0,0,0,,Fallback to Default style'
        ].join('\r\n');

        const doc = parseAssSubtitles(script);

        expect(Object.isFrozen(doc)).toBe(true);
        expect(Object.isFrozen(doc.styles)).toBe(true);
        expect(Object.isFrozen(doc.cues)).toBe(true);
        expect(doc.playResX).toBe(1920);
        expect(doc.playResY).toBe(1080);
        expect(doc.wrapStyle).toBe(2);
        expect(doc.scaledBorderAndShadow).toBe(false);
        expect(doc.hasAnimatedCues).toBe(false);

        const defaultStyle = doc.styles.get('Default');

        expect(defaultStyle).toBeDefined();
        expect(Object.isFrozen(defaultStyle)).toBe(true);
        expect(defaultStyle).toEqual({
            alignment: 8,
            angle: -12,
            backColor: 'rgba(0, 255, 0, 0)',
            bold: true,
            borderStyle: 1,
            fontName: 'Roboto',
            fontSize: 54,
            italic: true,
            marginL: 40,
            marginR: 50,
            marginV: 60,
            name: 'Default',
            outline: 3,
            outlineColor: 'rgba(255, 0, 0, 0.498)',
            primaryColor: 'rgba(255, 255, 255, 1)',
            scaleX: 110,
            scaleY: 95,
            secondaryColor: 'rgba(255, 255, 0, 1)',
            shadow: 2.5,
            spacing: 1.5,
            strikeOut: true,
            underline: true
        });

        const boxedStyle = doc.styles.get('Boxed');

        expect(boxedStyle?.borderStyle).toBe(3);
        expect(boxedStyle?.alignment).toBe(2);
        expect(boxedStyle?.outlineColor).toBe('rgba(0, 255, 0, 1)');

        expect(doc.cues).toHaveLength(3);
        expect(doc.cues[0]?.layer).toBe(2);
        expect(doc.cues[0]?.startSec).toBeCloseTo(1.5, 5);
        expect(doc.cues[0]?.endSec).toBeCloseTo(4.25, 5);
        expect(doc.cues[0]?.text).toBe('Hello, world, how are you?');
        expect(doc.cues[1]?.styleName).toBe('Boxed');
        expect(doc.cues[1]?.marginL).toBe(100);
        expect(doc.cues[2]?.styleName).toBe('Default');
        expect(doc.cues[2]?.startSec).toBeCloseTo(62.125, 5);
    });

    test('prevents prototype-chain lookups and pollution for untrusted style, alignment, and wrapStyle names', () => {
        const script = [
            '[Script Info]',
            'WrapStyle: constructor',
            'WrapStyle: toString',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, Alignment',
            'Style: Default, Arial, 24, valueOf',
            'Style: __proto__, Courier, 32, toString',
            '[Events]',
            'Format: Start, End, Style, Text',
            'Dialogue: 0:00:01.00,0:00:03.00,toString,{\\rconstructor\\anvalueOf}SafeProtoFallback',
            'Dialogue: 0:00:04.00,0:00:06.00,__proto__,ExplicitProtoStyle'
        ].join('\n');

        const doc = parseAssSubtitles(script);

        expect(doc.wrapStyle).toBe(0);
        expect(doc.styles.get('toString')).toBeUndefined();
        expect(doc.styles.get('constructor')).toBeUndefined();
        expect(doc.styles.get('__proto__')?.fontName).toBe('Courier');
        expect(doc.styles.get('Default')?.alignment).toBe(2);
        expect(Object.prototype).not.toHaveProperty('fontName');

        const fallbackCue = requireDefined(doc.cues[0]);

        expect(fallbackCue.styleName).toBe('Default');
        expect(fallbackCue.alignment).toBe(2);
        expect(fallbackCue.spans[0]?.fontName).toBe('Arial');
        expect(fallbackCue.spans[0]?.fontSize).toBe(24);

        const protoStyleCue = requireDefined(doc.cues[1]);

        expect(protoStyleCue.styleName).toBe('__proto__');
        expect(protoStyleCue.alignment).toBe(2);
        expect(protoStyleCue.spans[0]?.fontName).toBe('Courier');
    });

    test('parses ScaledBorderAndShadow yes/1/0, legacy [V4 Styles] alignment conversion, and decimal colors', () => {
        const script = [
            '[Script Info]',
            'PlayResX: 0',
            'PlayResY: -100',
            'PlayResX: notanumber',
            'ScaledBorderAndShadow: 0',
            'ScaledBorderAndShadow: yes',
            'ScaledBorderAndShadow: 1',
            '[V4 Styles]',
            'Format: Name, PrimaryColour, Alignment, ',
            'Style: BotL, 16777215, 1',
            'Style: BotC, 255, 2',
            'Style: BotR, 65280, 3',
            'Style: TopL, 16711680, 5',
            'Style: TopC, -1, 6',
            'Style: TopR, 0, 7',
            'Style: MidL, 0, 9',
            'Style: MidC, 0, 10',
            'Style: MidR, 0, 11',
            'Style: BadAlign, 0, 42',
            'Style: MissingAlign, 0'
        ].join('\n');

        const doc = parseAssSubtitles(script);

        expect(doc.playResX).toBe(384);
        expect(doc.playResY).toBe(288);
        expect(doc.scaledBorderAndShadow).toBe(true);
        expect(doc.wrapStyle).toBe(0);
        expect(doc.styles.get('BotL')?.primaryColor).toBe(
            'rgba(255, 255, 255, 1)'
        );
        expect(doc.styles.get('BotL')?.alignment).toBe(1);
        expect(doc.styles.get('BotC')?.primaryColor).toBe('rgba(255, 0, 0, 1)');
        expect(doc.styles.get('BotR')?.primaryColor).toBe('rgba(0, 255, 0, 1)');
        expect(doc.styles.get('TopL')?.primaryColor).toBe('rgba(0, 0, 255, 1)');
        expect(doc.styles.get('TopL')?.alignment).toBe(7);
        expect(doc.styles.get('TopC')?.primaryColor).toBe(
            'rgba(255, 255, 255, 0)'
        );
        expect(doc.styles.get('TopC')?.alignment).toBe(8);
        expect(doc.styles.get('TopR')?.alignment).toBe(9);
        expect(doc.styles.get('MidL')?.alignment).toBe(4);
        expect(doc.styles.get('MidC')?.alignment).toBe(5);
        expect(doc.styles.get('MidR')?.alignment).toBe(6);
        expect(doc.styles.get('BadAlign')?.alignment).toBe(2);
        expect(doc.styles.get('MissingAlign')?.alignment).toBe(2);
    });

    test('fixes \\t(...) nested-tag corruption, preserves alpha on 6-hex \\c, handles unclosed braces, and supports all ASS/SSA tags', () => {
        const script = [
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
            'Style: Default, Arial, 24, &H80FFFFFF, &H0000FFFF, &H00000000, &H40000000, 0, 0, 0, 0, 100, 100, 0, 0, 2, 10, 10, 10, 2, 2, 1',
            'Style: Alt, Georgia, 36, &H0000FF00, &H00FF0000, &H000000FF, &H00112233, 1, 1, 1, 1, 120, 90, 2, 15, 8, 20, 20, 20, 4, 3, 1',
            '[Events]',
            'Format: Layer, Start, End, Style, Text',
            'Dialogue: 0,0:00:01.00,0:00:06.00,Default,{\\t(0,500,\\alpha&HFF&)\\c&H0000FF&\\2c&HFF0000&\\3c&H00FF00&\\4c&H80112233&\\1a&H40&\\2a&H80&\\3a&HC0&\\4a&HFF&\\fnCourier New\\fs40\\fscx125\\fscy75\\fsp3.5\\frz30\\bord5\\shad4\\b1\\i1\\u1\\s1\\clip(100,200,50,100)}First{\\c\\1c&H00FF00&\\2c\\3c\\4c\\1a\\2a\\3a\\4a\\alpha\\fn\\fs\\fscx\\fscy\\fsp\\frz\\fr\\bord\\shad\\b\\i\\u\\s}Reset{\\r*Alt}AltSpan{\\r}BackToBase{\\rMissing}FallbackBase',
            'Dialogue: 0,0:00:02.00,0:00:05.00,Default,{\\a6\\iclip(10,20,30,40)\\fr-15\\pos(100,200)\\move(10,20,110,220,500,1500)\\fad(200,300)\\fade(255,0,128,0,500,2000,2500)}Literal {unclosed brace survives\\NLine\\nTwo\\hNBSP',
            'Dialogue: 0,0:00:03.00,0:00:04.00,Default,{\\blur3\\org(10,20)\\pos(100)\\pos(10,)\\pos(a,b)\\move(1,2,3)\\fad(-10,50)\\fad(bad)\\fade(1,2,3)\\clip(m 0 0 l 5 5)\\an0\\a99\\alphaZZ\\1aZZ\\1cZZ\\2cZZ\\3cZZ\\4cZZ\\fs0\\i0\\u0\\s0\\t(noSlash)\\t(a,\\fs30)\\t(1,2,3,4,\\fs30)\\t(0,\\fs30)\\t(\\blur2\\fs0\\alphaZZ\\1aZZ\\cZZ\\3cZZ)}Safe{\\p1}m 0 0 l 50 50{unclosed inside drawing',
            'Dialogue: 0,0:00:04.00,0:00:05.00,Default,{\\k50}Hel{\\K40}lo {\\kf30}Wo{\\ko20}rld',
            'Dialogue: 0,0:00:05.00,0:00:06.00,Default,{\\t(0,500\\fs42)}NoCommaTransform'
        ].join('\r');

        const doc = parseAssSubtitles(script);

        expect(doc.hasAnimatedCues).toBe(true);
        expect(doc.cues).toHaveLength(5);

        const cue0 = requireDefined(doc.cues[0]);

        expect(cue0.clip).toEqual({
            inverse: false,
            x1: 50,
            x2: 100,
            y1: 100,
            y2: 200
        });

        const firstSpan = requireDefined(cue0.spans[0]);

        expect(firstSpan.alpha).toBe(1);
        expect(firstSpan.transforms).toHaveLength(1);
        expect(firstSpan.transforms[0]).toEqual({
            accel: 1,
            t1Ms: 0,
            t2Ms: 500,
            target: { alpha: 0 }
        });
        expect(firstSpan.primaryColor).toBe('rgba(255, 0, 0, 0.749)');
        expect(firstSpan.secondaryColor).toBe('rgba(0, 0, 255, 0.498)');
        expect(firstSpan.outlineColor).toBe('rgba(0, 255, 0, 0.2471)');
        expect(firstSpan.backColor).toBe('rgba(51, 34, 17, 0)');
        expect(firstSpan.fontName).toBe('Courier New');
        expect(firstSpan.fontSize).toBe(40);
        expect(firstSpan.scaleX).toBe(125);
        expect(firstSpan.scaleY).toBe(75);
        expect(firstSpan.letterSpacing).toBe(3.5);
        expect(firstSpan.rotationZ).toBe(30);
        expect(firstSpan.border).toBe(5);
        expect(firstSpan.shadow).toBe(4);
        expect(firstSpan.bold).toBe(true);
        expect(firstSpan.italic).toBe(true);
        expect(firstSpan.underline).toBe(true);
        expect(firstSpan.strikeOut).toBe(true);

        const resetSpan = requireDefined(cue0.spans[1]);

        expect(resetSpan.primaryColor).toBe('rgba(0, 255, 0, 0.498)');
        expect(resetSpan.fontName).toBe('Arial');
        expect(resetSpan.fontSize).toBe(24);
        expect(resetSpan.scaleX).toBe(100);
        expect(resetSpan.scaleY).toBe(100);
        expect(resetSpan.letterSpacing).toBe(0);
        expect(resetSpan.rotationZ).toBe(0);
        expect(resetSpan.border).toBe(2);
        expect(resetSpan.shadow).toBe(2);
        expect(resetSpan.bold).toBe(false);
        expect(resetSpan.italic).toBe(false);
        expect(resetSpan.underline).toBe(false);
        expect(resetSpan.strikeOut).toBe(false);

        const altSpan = requireDefined(cue0.spans[2]);

        expect(altSpan.fontName).toBe('Georgia');
        expect(altSpan.fontSize).toBe(36);
        expect(altSpan.bold).toBe(true);
        expect(altSpan.transforms).toEqual([]);

        const backToBaseSpan = requireDefined(cue0.spans[3]);

        expect(backToBaseSpan.fontName).toBe('Arial');
        expect(backToBaseSpan.bold).toBe(false);

        const fallbackBaseSpan = requireDefined(cue0.spans[4]);

        expect(fallbackBaseSpan.fontName).toBe('Arial');

        const cue1 = requireDefined(doc.cues[1]);

        expect(cue1.alignment).toBe(8);
        expect(cue1.clip).toEqual({
            inverse: true,
            x1: 10,
            x2: 30,
            y1: 20,
            y2: 40
        });
        expect(cue1.position).toBeNull();
        expect(cue1.move).toEqual({
            t1Ms: 500,
            t2Ms: 1500,
            x1: 10,
            x2: 110,
            y1: 20,
            y2: 220
        });
        expect(cue1.fade).toBeNull();
        expect(cue1.complexFade).toEqual({
            a1: 255,
            a2: 0,
            a3: 128,
            t1Ms: 0,
            t2Ms: 500,
            t3Ms: 2000,
            t4Ms: 2500
        });
        expect(cue1.text).toBe(
            'Literal {unclosed brace survives\nLine Two\u00A0NBSP'
        );
        expect(cue1.spans[0]?.rotationZ).toBe(-15);

        const cue2 = requireDefined(doc.cues[2]);

        expect(cue2.text).toBe('Safe');
        expect(cue2.spans[0]?.transforms).toEqual([]);

        const cue3 = requireDefined(doc.cues[3]);

        expect(cue3.spans.map((span) => span.karaoke)).toEqual([
            { durationMs: 500, mode: 'k', startMs: 0 },
            { durationMs: 400, mode: 'kf', startMs: 500 },
            { durationMs: 300, mode: 'kf', startMs: 900 },
            { durationMs: 200, mode: 'ko', startMs: 1200 }
        ]);
    });

    test('skips malformed lines, directives before Format headers, out-of-range timestamps, and drawing-only lines', () => {
        const script = [
            '[V4+ Styles]',
            'Style: IgnoredBeforeFormat, Arial, 20',
            'Format: Fontname, Fontsize',
            'Style: MissingNameColumn, 20',
            'UnknownDirective: value',
            '[Events]',
            'Dialogue: 0,0:00:01.00,0:00:02.00,Default,Ignored before Format',
            'Format: Layer, Start, End, Text',
            'Comment: 0,0:00:01.00,0:00:02.00,Comment line skipped',
            'Dialogue: 0,badtime,0:00:02.00,Bad start',
            'Dialogue: 0,0:60:00.00,0:61:00.00,Invalid minutes >= 60',
            'Dialogue: 0,0:00:60.00,0:01:05.00,Invalid seconds >= 60',
            'Dialogue: 0,0:00:02.00,0:00:01.00,End before start',
            'Dialogue: 0,0:00:02.00,0:00:02.00,Zero duration',
            'Dialogue: 0,0:00:01.00',
            'Dialogue: 0,0:00:01.00,0:00:02.00,',
            'Dialogue: 0,0:00:01.00,0:00:02.00,{\\p1}m 0 0 l 10 10{\\p0}',
            'Dialogue: 0,0:00:01.00,0:00:02.00,Valid line'
        ].join('\n');

        const doc = parseAssSubtitles(script);

        expect(doc.styles.size).toBe(0);
        expect(doc.cues).toHaveLength(1);
        expect(doc.cues[0]?.text).toBe('Valid line');
    });
});

describe('ASS time evaluation helpers', () => {
    test('evaluates \\fade(a1,a2,a3,t1,t2,t3,t4) and \\fad(inMs,outMs) across all phases', () => {
        const doc = parseAssSubtitles(
            [
                '[Events]',
                'Format: Start, End, Text',
                'Dialogue: 0:00:01.00,0:00:05.00,{\\fade(255,0,255,500,1500,2500,3500)}Complex',
                'Dialogue: 0:00:01.00,0:00:05.00,{\\fad(1000,1000)}Simple',
                'Dialogue: 0:00:01.00,0:00:05.00,Plain'
            ].join('\n')
        );
        const complexCue = requireDefined(doc.cues[0]);
        const simpleCue = requireDefined(doc.cues[1]);
        const plainCue = requireDefined(doc.cues[2]);

        expect(evaluateAssCueOpacity(complexCue, 1.0)).toBe(0);
        expect(evaluateAssCueOpacity(complexCue, 1.5)).toBe(0);
        expect(evaluateAssCueOpacity(complexCue, 2.0)).toBeCloseTo(0.5, 4);
        expect(evaluateAssCueOpacity(complexCue, 3.0)).toBe(1);
        expect(evaluateAssCueOpacity(complexCue, 4.0)).toBeCloseTo(0.5, 4);
        expect(evaluateAssCueOpacity(complexCue, 4.8)).toBe(0);

        expect(evaluateAssCueOpacity(simpleCue, 1.5)).toBeCloseTo(0.5, 4);
        expect(evaluateAssCueOpacity(simpleCue, 3.0)).toBe(1);
        expect(evaluateAssCueOpacity(simpleCue, 4.5)).toBeCloseTo(0.5, 4);

        expect(evaluateAssCueOpacity(plainCue, 2.0)).toBe(1);
    });

    test('evaluates \\move(x1,y1,x2,y2[,t1,t2]) trajectories and static \\pos', () => {
        const doc = parseAssSubtitles(
            [
                '[Events]',
                'Format: Start, End, Text',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\move(0,100,400,300)}FullDuration',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\move(10,20,110,120,1000,3000)}Timed',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\move(10,20,110,120,2000,2000)}Instant',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\pos(50,60)}StaticPos',
                'Dialogue: 0:00:00.00,0:00:04.00,AutoAlign'
            ].join('\n')
        );

        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[0]), 2.0)
        ).toEqual({
            x: 200,
            y: 200
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[1]), 0.5)
        ).toEqual({
            x: 10,
            y: 20
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[1]), 2.0)
        ).toEqual({
            x: 60,
            y: 70
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[1]), 3.5)
        ).toEqual({
            x: 110,
            y: 120
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[2]), 1.5)
        ).toEqual({
            x: 10,
            y: 20
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[2]), 2.0)
        ).toEqual({
            x: 110,
            y: 120
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[3]), 2.0)
        ).toEqual({
            x: 50,
            y: 60
        });
        expect(
            evaluateAssCuePosition(requireDefined(doc.cues[4]), 2.0)
        ).toBeNull();
    });

    test('evaluates \\t(...) transforms with accel, all animatable targets, degenerate windows, and karaoke timing', () => {
        const doc = parseAssSubtitles(
            [
                '[Events]',
                'Format: Start, End, Text',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\t(0,2000,2,\\alpha&HFF&\\1a&H00&\\c&H0000FF&\\3c&HFF0000&\\fs60\\fscx200\\fscy50\\frz90\\bord6\\shad8)}Anim',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\t(2,\\fs40)\\t(1000,1000,\\fr45\\1c&H00FF00&)}Multi',
                'Dialogue: 0:00:00.00,0:00:04.00,{\\kf100}Sweep{\\k50}Snap{\\kf0}Instant'
            ].join('\n')
        );

        const animCue = requireDefined(doc.cues[0]);
        const animSpan = requireDefined(animCue.spans[0]);
        const atHalf = evaluateAssSpanStyle(animSpan, animCue, 1.0);

        expect(atHalf.alpha).toBeCloseTo(0.75, 4);
        expect(atHalf.fontSize).toBeCloseTo(30, 4);
        expect(atHalf.scaleX).toBeCloseTo(125, 4);
        expect(atHalf.scaleY).toBeCloseTo(87.5, 4);
        expect(atHalf.rotationZ).toBeCloseTo(22.5, 4);
        expect(atHalf.border).toBeCloseTo(3, 4);
        expect(atHalf.shadow).toBeCloseTo(3.5, 4);
        expect(atHalf.primaryColor).toBe('rgba(255, 191, 191, 1)');
        expect(atHalf.outlineColor).toBe('rgba(0, 0, 64, 1)');

        const multiCue = requireDefined(doc.cues[1]);
        const multiSpan = requireDefined(multiCue.spans[0]);
        const beforeSnap = evaluateAssSpanStyle(multiSpan, multiCue, 0.5);
        const afterSnap = evaluateAssSpanStyle(multiSpan, multiCue, 1.5);

        expect(beforeSnap.rotationZ).toBe(0);
        expect(afterSnap.rotationZ).toBe(45);

        const karaokeCue = requireDefined(doc.cues[2]);

        expect(
            evaluateAssSpanStyle(
                requireDefined(karaokeCue.spans[0]),
                karaokeCue,
                0.5
            ).karaokeProgress
        ).toBeCloseTo(0.5, 4);
        expect(
            evaluateAssSpanStyle(
                requireDefined(karaokeCue.spans[1]),
                karaokeCue,
                0.5
            ).karaokeProgress
        ).toBe(0);
        expect(
            evaluateAssSpanStyle(
                requireDefined(karaokeCue.spans[1]),
                karaokeCue,
                1.1
            ).karaokeProgress
        ).toBe(1);
        expect(
            evaluateAssSpanStyle(
                requireDefined(karaokeCue.spans[2]),
                karaokeCue,
                1.5
            ).karaokeProgress
        ).toBe(1);

        const rawColorSpan: AssSpan = Object.freeze({
            ...animSpan,
            primaryColor: 'red',
            transforms: Object.freeze([
                Object.freeze({
                    accel: 1,
                    t1Ms: 0,
                    t2Ms: 1000,
                    target: Object.freeze({
                        primaryAlpha: 0.5,
                        primaryColor: 'blue'
                    })
                })
            ])
        });

        expect(
            evaluateAssSpanStyle(rawColorSpan, animCue, 0.5).primaryColor
        ).toBe('red');
        expect(
            evaluateAssSpanStyle(rawColorSpan, animCue, 1.0).primaryColor
        ).toBe('blue');
    });
});

describe('findActiveAssCues', () => {
    test('uses binary search with prefix-max-end pruning, sorts by layer ascending, and memoizes steady windows', () => {
        const script = [
            '[Events]',
            'Format: Layer, Start, End, Style, Text',
            'Dialogue: 10,0:00:01.00,0:00:05.00,Default,Top layer',
            'Dialogue: 0,0:00:01.00,0:00:03.00,Default,Bottom layer',
            'Dialogue: 5,0:00:02.00,0:00:04.00,Default,Middle layer',
            'Dialogue: 1,0:00:10.00,0:00:12.00,Default,Late cue'
        ].join('\n');

        const doc = parseAssSubtitles(script);
        const emptyDoc = parseAssSubtitles('');

        expect(findActiveAssCues(emptyDoc, 1.0)).toEqual([]);
        expect(findActiveAssCues(doc, Number.NaN)).toEqual([]);
        expect(findActiveAssCues(doc, 0.5)).toEqual([]);

        const at1First = findActiveAssCues(doc, 1.0);
        const at1Cached = findActiveAssCues(doc, 1.5);

        expect(Object.isFrozen(at1First)).toBe(true);
        expect(at1Cached).toBe(at1First);
        expect(at1First.map((cue) => [cue.layer, cue.text])).toEqual([
            [0, 'Bottom layer'],
            [10, 'Top layer']
        ]);

        const at2 = findActiveAssCues(doc, 2.5);

        expect(at2.map((cue) => [cue.layer, cue.text])).toEqual([
            [0, 'Bottom layer'],
            [5, 'Middle layer'],
            [10, 'Top layer']
        ]);

        const at3 = findActiveAssCues(doc, 3.0);

        expect(at3.map((cue) => [cue.layer, cue.text])).toEqual([
            [5, 'Middle layer'],
            [10, 'Top layer']
        ]);

        expect(findActiveAssCues(doc, 5.0)).toEqual([]);
        expect(findActiveAssCues(doc, 7.0)).toEqual([]);
        expect(findActiveAssCues(doc, 10.5).map((cue) => cue.text)).toEqual([
            'Late cue'
        ]);
        expect(findActiveAssCues(doc, 13.0)).toEqual([]);
    });
});

import { describe, expect, test } from 'vitest';
import { findActiveAssCues, parseAssSubtitles } from '../assParser';

describe('parseAssSubtitles', () => {
    test('parses [Script Info], [V4+ Styles], &HAABBGGRR colors, and [Events] while preserving commas in Dialogue text', () => {
        const script = [
            '\uFEFF[Script Info]',
            '; Leading comment',
            '!: Meta comment',
            'Title: Demo',
            'PlayResX: 1920',
            'PlayResY: 1080',
            'MalformedLineWithoutColon',
            '',
            '[Aegisub Project Garbage]',
            'Last Style Storage: Default',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, Alignment, MarginL, MarginR, MarginV, Outline, Shadow, BorderStyle',
            'Style: Default, Roboto, 54, &H00FFFFFF, &H800000FF, &HFF00FF00, -1, 1, 1, 1, 8, 40, 50, 60, 3, 2.5, 1',
            'Style: Boxed, , 0, invalidColor, &H00FF00, &H00000000, 0, , nope, 0, 99, , -5, abc, 1, 0, 3',
            'Style: , Arial, 20, &H00FFFFFF, &H00000000, &H00000000, 0, 0, 0, 0, 2, 10, 10, 10, 1, 1, 1',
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

        const defaultStyle = doc.styles['Default'];

        expect(defaultStyle).toBeDefined();
        expect(Object.isFrozen(defaultStyle)).toBe(true);
        expect(defaultStyle).toEqual({
            alignment: 8,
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
            shadow: 2.5,
            strikeOut: true,
            underline: true
        });

        const boxedStyle = doc.styles['Boxed'];

        expect(boxedStyle).toEqual({
            alignment: 2,
            backColor: 'rgba(0, 0, 0, 1)',
            bold: false,
            borderStyle: 3,
            fontName: 'Arial',
            fontSize: 20,
            italic: false,
            marginL: 10,
            marginR: 0,
            marginV: 10,
            name: 'Boxed',
            outline: 1,
            outlineColor: 'rgba(0, 255, 0, 1)',
            primaryColor: 'rgba(255, 255, 255, 1)',
            shadow: 0,
            strikeOut: false,
            underline: false
        });

        expect(doc.cues).toHaveLength(3);

        const cue0 = doc.cues[0];

        expect(cue0?.layer).toBe(2);
        expect(cue0?.startSec).toBeCloseTo(1.5, 5);
        expect(cue0?.endSec).toBeCloseTo(4.25, 5);
        expect(cue0?.text).toBe('Hello, world, how are you?');
        expect(cue0?.marginL).toBe(40);
        expect(cue0?.marginR).toBe(50);
        expect(cue0?.marginV).toBe(60);

        const cue1 = doc.cues[1];

        expect(cue1?.styleName).toBe('Boxed');
        expect(cue1?.marginL).toBe(100);
        expect(cue1?.marginR).toBe(120);
        expect(cue1?.marginV).toBe(80);
        expect(cue1?.text).toBe('Override margins, keep, commas');

        const cue2 = doc.cues[2];

        expect(cue2?.styleName).toBe('Default');
        expect(cue2?.startSec).toBeCloseTo(62.125, 5);
        expect(cue2?.endSec).toBeCloseTo(65.5, 5);
    });

    test('parses legacy [V4 Styles] alignment conversion and decimal colors', () => {
        const script = [
            '[Script Info]',
            'PlayResX: 0',
            'PlayResY: -100',
            'PlayResX: notanumber',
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
        expect(doc.styles['BotL']?.primaryColor).toBe('rgba(255, 255, 255, 1)');
        expect(doc.styles['BotL']?.alignment).toBe(1);
        expect(doc.styles['BotC']?.primaryColor).toBe('rgba(255, 0, 0, 1)');
        expect(doc.styles['BotC']?.alignment).toBe(2);
        expect(doc.styles['BotR']?.primaryColor).toBe('rgba(0, 255, 0, 1)');
        expect(doc.styles['BotR']?.alignment).toBe(3);
        expect(doc.styles['TopL']?.primaryColor).toBe('rgba(0, 0, 255, 1)');
        expect(doc.styles['TopL']?.alignment).toBe(7);
        expect(doc.styles['TopC']?.primaryColor).toBe('rgba(255, 255, 255, 0)');
        expect(doc.styles['TopC']?.alignment).toBe(8);
        expect(doc.styles['TopR']?.alignment).toBe(9);
        expect(doc.styles['MidL']?.alignment).toBe(4);
        expect(doc.styles['MidC']?.alignment).toBe(5);
        expect(doc.styles['MidR']?.alignment).toBe(6);
        expect(doc.styles['BadAlign']?.alignment).toBe(2);
        expect(doc.styles['MissingAlign']?.alignment).toBe(2);
    });

    test('parses all inline ASS override tags, escapes, vector drawing stripping, and unknown tags gracefully', () => {
        const script = [
            '[Events]',
            'Format: Layer, Start, End, Style, Text',
            'Dialogue: 0,0:00:01.00,0:00:06.00,MissingStyle,{\\pos(320.5, 240)\\an5\\fad(250, 500)\\blur2\\t(\\fs99)}{inline comment}Start {\\b1\\i1\\u1\\s1\\fs36\\c&H0000FF&\\3c&HFF0000&\\alpha&H80&}Styled{\\b0\\i0\\u0\\s0\\1c&H00FF00&\\fs0\\alpha&H00&}End\\NLine\\nTwo\\hNBSP{\\p1}m 0 0 l 100 0 100 100{\\p0}Tail',
            'Dialogue: 0,0:00:02.00,0:00:03.00,Default,{\\pos(100)\\pos(a,b)\\pos(10,)\\fad(-10,50)\\fad(bad)\\an0}Malformed tags survive{unclosed tag',
            'Dialogue: 0,0:00:04.00,0:00:05.00,Default,{\\p1}m 0 0 l 50 50{\\p0}'
        ].join('\r');

        const doc = parseAssSubtitles(script);

        expect(doc.cues).toHaveLength(2);

        const cue = doc.cues[0];

        expect(cue?.styleName).toBe('Default');
        expect(cue?.alignment).toBe(5);
        expect(cue?.position).toEqual({ x: 320.5, y: 240 });
        expect(cue?.fade).toEqual({ inMs: 250, outMs: 500 });
        expect(cue?.text).toBe('Start StyledEnd\nLine Two\u00A0NBSPTail');
        expect(cue?.spans).toHaveLength(4);

        const span0 = cue?.spans[0];
        const span1 = cue?.spans[1];
        const span2 = cue?.spans[2];
        const span3 = cue?.spans[3];

        expect(span0?.text).toBe('Start ');
        expect(span0?.bold).toBe(false);
        expect(span0?.fontSize).toBe(20);

        expect(span1).toEqual({
            alpha: 0.498,
            bold: true,
            fontSize: 36,
            italic: true,
            outlineColor: 'rgba(0, 0, 255, 1)',
            primaryColor: 'rgba(255, 0, 0, 1)',
            strikeOut: true,
            text: 'Styled',
            underline: true
        });

        expect(span2).toEqual({
            alpha: 1,
            bold: false,
            fontSize: 36,
            italic: false,
            outlineColor: 'rgba(0, 0, 255, 1)',
            primaryColor: 'rgba(0, 255, 0, 1)',
            strikeOut: false,
            text: 'End\nLine Two\u00A0NBSP',
            underline: false
        });

        expect(span3?.text).toBe('Tail');

        const malformedCue = doc.cues[1];

        expect(malformedCue?.position).toBeNull();
        expect(malformedCue?.fade).toBeNull();
        expect(malformedCue?.alignment).toBe(2);
        expect(malformedCue?.text).toBe('Malformed tags survive');
    });

    test('skips malformed lines, directives before Format headers, invalid timestamps, and inverted durations', () => {
        const script = [
            '[V4+ Styles]',
            'Style: IgnoredBeforeFormat, Arial, 20',
            'UnknownDirective: value',
            '[Events]',
            'Dialogue: 0,0:00:01.00,0:00:02.00,Default,Ignored before Format',
            'Format: Layer, Start, End, Text',
            'Comment: 0,0:00:01.00,0:00:02.00,Comment line skipped',
            'Dialogue: 0,badtime,0:00:02.00,Bad start',
            'Dialogue: 0,0:00:02.00,0:00:01.00,End before start',
            'Dialogue: 0,0:00:02.00,0:00:02.00,Zero duration',
            'Dialogue: 0,0:00:01.00',
            'Dialogue: 0,0:00:01.00,0:00:02.00,',
            'Dialogue: 0,0:00:01.00,0:00:02.00,Valid line'
        ].join('\n');

        const doc = parseAssSubtitles(script);

        expect(Object.keys(doc.styles)).toEqual([]);
        expect(doc.cues).toHaveLength(1);
        expect(doc.cues[0]?.text).toBe('Valid line');
    });
});

describe('findActiveAssCues', () => {
    test('returns active cues sorted by layer ascending and respects half-open [start, end) intervals', () => {
        const script = [
            '[Events]',
            'Format: Layer, Start, End, Style, Text',
            'Dialogue: 10,0:00:01.00,0:00:05.00,Default,Top layer',
            'Dialogue: 0,0:00:01.00,0:00:03.00,Default,Bottom layer',
            'Dialogue: 5,0:00:02.00,0:00:04.00,Default,Middle layer'
        ].join('\n');

        const doc = parseAssSubtitles(script);
        const emptyDoc = parseAssSubtitles('');

        expect(findActiveAssCues(emptyDoc, 1.0)).toEqual([]);
        expect(findActiveAssCues(doc, Number.NaN)).toEqual([]);
        expect(findActiveAssCues(doc, 0.5)).toEqual([]);

        const at1 = findActiveAssCues(doc, 1.0);

        expect(Object.isFrozen(at1)).toBe(true);
        expect(at1.map((cue) => [cue.layer, cue.text])).toEqual([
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
    });
});

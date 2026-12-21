import { describe, expect, test } from 'vitest';
import { findActiveVttCues, parseVtt, parseVttTimestamp } from '../vttParser';

describe('vttParser', () => {
    test('parses valid WebVTT and SRT timestamps and rejects malformed tokens', () => {
        expect(parseVttTimestamp('00:00:00.000')).toBe(0);
        expect(parseVttTimestamp('00:01:02.345')).toBeCloseTo(62.345, 6);
        expect(parseVttTimestamp('01:02:03.4')).toBeCloseTo(3723.4, 6);
        expect(parseVttTimestamp('2:05:10.05')).toBeCloseTo(7510.05, 6);
        expect(parseVttTimestamp('01:02.345')).toBeCloseTo(62.345, 6);
        expect(parseVttTimestamp(' 00:01:02,345 ')).toBeCloseTo(62.345, 6);
        expect(parseVttTimestamp('02:03,450')).toBeCloseTo(123.45, 6);

        expect(parseVttTimestamp('')).toBeNull();
        expect(parseVttTimestamp('abc')).toBeNull();
        expect(parseVttTimestamp('00:01:02')).toBeNull();
        expect(parseVttTimestamp('-00:01:02.000')).toBeNull();
        expect(parseVttTimestamp('00:60:00.000')).toBeNull();
        expect(parseVttTimestamp('00:00:60.000')).toBeNull();
        expect(parseVttTimestamp('00:00:01.1234')).toBeNull();
    });

    test('parses WebVTT with BOM, CRLF, header metadata, NOTE/STYLE/REGION blocks, cue IDs, and settings', () => {
        const raw = [
            '\uFEFFWEBVTT - Sample Track',
            'Kind: captions',
            '',
            'STYLE',
            '::cue { color: yellow; }',
            '',
            'REGION',
            'id:top-box',
            'width:40%',
            '',
            'NOTE This is a single-line note',
            '',
            'NOTE',
            'Multi-line comment block',
            '',
            'cue-late',
            '00:00:10.000 --> 00:00:12.000 align:end line:99%',
            'Late right cue',
            '',
            '00:00:01.000 --> 00:00:04.000 align:start line:2% position:50% orphanToken',
            'Early left cue',
            '',
            '00:00:05.000 --> 00:00:08.000 align:middle line:42.5%,center',
            'Middle cue',
            '',
            '00:00:08.000 --> 00:00:09.000 align:left line:-1',
            'Left auto-line',
            '',
            '00:00:09.000 --> 00:00:09.500 align:right align:invalid line:auto',
            'Right preserved',
            '',
            '00:00:09.500 --> 00:00:10.000 align:center',
            'Center cue'
        ].join('\r\n');

        const doc = parseVtt(raw);

        expect(Object.isFrozen(doc)).toBe(true);
        expect(Object.isFrozen(doc.cues)).toBe(true);
        expect(doc.cues).toHaveLength(6);

        expect(doc.cues[0]).toStrictEqual({
            align: 'left',
            endSec: 4,
            linePct: 5,
            lines: [
                [
                    {
                        bold: false,
                        italic: false,
                        text: 'Early left cue',
                        underline: false
                    }
                ]
            ],
            startSec: 1
        });
        expect(doc.cues[1]).toMatchObject({
            align: 'center',
            endSec: 8,
            linePct: 42.5,
            startSec: 5
        });
        expect(doc.cues[2]).toMatchObject({
            align: 'left',
            endSec: 9,
            linePct: null,
            startSec: 8
        });
        expect(doc.cues[3]).toMatchObject({
            align: 'right',
            endSec: 9.5,
            linePct: null,
            startSec: 9
        });
        expect(doc.cues[4]).toMatchObject({
            align: 'center',
            endSec: 10,
            linePct: null,
            startSec: 9.5
        });
        expect(doc.cues[5]).toMatchObject({
            align: 'right',
            endSec: 12,
            linePct: 95,
            startSec: 10
        });

        const firstCue = doc.cues[0];

        expect(Object.isFrozen(firstCue)).toBe(true);
        expect(Object.isFrozen(firstCue?.lines)).toBe(true);
        expect(Object.isFrozen(firstCue?.lines[0])).toBe(true);
        expect(Object.isFrozen(firstCue?.lines[0]?.[0])).toBe(true);
    });

    test('parses SRT format with numeric indices, comma decimals, and CR-only line endings', () => {
        const srt = [
            '1',
            '00:00:01,500 --> 00:00:03,250',
            'First SRT line',
            'Second SRT line',
            '',
            '2',
            '00:00:04,000 --> 00:00:06,000',
            '<i>Italic SRT</i>'
        ].join('\r');

        const doc = parseVtt(srt);

        expect(doc.cues).toHaveLength(2);
        expect(doc.cues[0]).toStrictEqual({
            align: 'center',
            endSec: 3.25,
            linePct: null,
            lines: [
                [
                    {
                        bold: false,
                        italic: false,
                        text: 'First SRT line',
                        underline: false
                    }
                ],
                [
                    {
                        bold: false,
                        italic: false,
                        text: 'Second SRT line',
                        underline: false
                    }
                ]
            ],
            startSec: 1.5
        });
        expect(doc.cues[1]?.lines).toStrictEqual([
            [
                {
                    bold: false,
                    italic: true,
                    text: 'Italic SRT',
                    underline: false
                }
            ]
        ]);
    });

    test('parses recognized VTT tags, preserves non-tag angle brackets, and decodes named and numeric HTML entities once', () => {
        const raw = [
            'WEBVTT',
            '',
            '00:00:01.000 --> 00:00:05.000',
            '<v Speaker>Hello <c.yellow>world</c> <00:00:02.000><lang en><ruby>漢<rt>かん</rt></ruby></lang> <b.loud>bold</b> <i>italic</i> <u>under</u>',
            '<b><i><u>all</u></i></b></b></i></u> plain',
            '',
            '00:00:06.000 --> 00:00:08.000',
            '<i>Line one',
            'Line two</i>',
            '',
            '00:00:09.000 --> 00:00:11.000',
            'a < b > c &amp; &lt; &gt; &nbsp; &lrm; &rlm; &quot; &apos; &#39; &#x27; &#x41; &amp;lt; &copy; &#0; &#xD800; &#99999999; <00:99:00.000> <> a < b <i>ok</i>'
        ].join('\n');

        const doc = parseVtt(raw);

        expect(doc.cues).toHaveLength(3);
        expect(doc.cues[0]?.lines[0]).toStrictEqual([
            {
                bold: false,
                italic: false,
                text: 'Hello world 漢かん ',
                underline: false
            },
            { bold: true, italic: false, text: 'bold', underline: false },
            { bold: false, italic: false, text: ' ', underline: false },
            { bold: false, italic: true, text: 'italic', underline: false },
            { bold: false, italic: false, text: ' ', underline: false },
            { bold: false, italic: false, text: 'under', underline: true }
        ]);
        expect(doc.cues[0]?.lines[1]).toStrictEqual([
            { bold: true, italic: true, text: 'all', underline: true },
            { bold: false, italic: false, text: ' plain', underline: false }
        ]);

        expect(doc.cues[1]?.lines).toStrictEqual([
            [{ bold: false, italic: true, text: 'Line one', underline: false }],
            [{ bold: false, italic: true, text: 'Line two', underline: false }]
        ]);

        expect(doc.cues[2]?.lines[0]).toStrictEqual([
            {
                bold: false,
                italic: false,
                text: "a < b > c & < > \u00A0 \u200E \u200F \" ' ' ' A &lt; &copy; &#0; &#xD800; &#99999999; <00:99:00.000> <> a < b ",
                underline: false
            },
            {
                bold: false,
                italic: true,
                text: 'ok',
                underline: false
            }
        ]);
    });

    test('preserves trailing unclosed angle brackets and unrecognized HTML markup safely as literal canvas text', () => {
        const raw = [
            'WEBVTT',
            '',
            '00:00:01.000 --> 00:00:03.000',
            '<script>alert(1)</script> x < y'
        ].join('\n');

        const doc = parseVtt(raw);

        expect(doc.cues).toHaveLength(1);
        expect(doc.cues[0]?.lines[0]).toStrictEqual([
            {
                bold: false,
                italic: false,
                text: '<script>alert(1)</script> x < y',
                underline: false
            }
        ]);
    });

    test('skips malformed, empty, invalid-timing, and tag-only cue blocks cleanly', () => {
        const raw = [
            '',
            '   ',
            'Stray block without timing line',
            'SingleLineWithIdOnly',
            '00:00:01.000 -->\nMissing end timestamp',
            'bad --> 00:00:02.000\nBad start',
            '00:00:01.000 --> bad\nBad end',
            '00:00:05.000 --> 00:00:05.000\nZero duration',
            '00:00:06.000 --> 00:00:04.000\nNegative duration',
            '00:00:01.000 --> 00:00:02.000\n<v Speaker></v>',
            '00:00:01.000 --> 00:00:02.000',
            '\n00:00:02.000 --> 00:00:03.000\nValid\n'
        ].join('\n\n');

        const doc = parseVtt(raw);

        expect(doc.cues).toHaveLength(1);
        expect(doc.cues[0]?.lines[0]?.[0]?.text).toBe('Valid');
    });

    test('finds active cues with WeakMap validity-window caching, half-open [startSec, endSec) bounds, and handles empty/non-finite queries', () => {
        const emptyDoc = parseVtt('WEBVTT');

        expect(findActiveVttCues(emptyDoc, 1)).toStrictEqual([]);
        expect(Object.isFrozen(findActiveVttCues(emptyDoc, 1))).toBe(true);

        const doc = parseVtt(
            [
                'WEBVTT',
                '',
                '00:00:02.000 --> 00:00:06.000',
                'First',
                '',
                '00:00:04.000 --> 00:00:08.000',
                'Overlap',
                '',
                '00:00:10.000 --> 00:00:12.000',
                'Later'
            ].join('\n')
        );

        expect(findActiveVttCues(doc, Number.NaN)).toStrictEqual([]);
        expect(findActiveVttCues(doc, Number.POSITIVE_INFINITY)).toStrictEqual(
            []
        );
        expect(findActiveVttCues(doc, 1.0)).toStrictEqual([]);
        expect(findActiveVttCues(doc, 1.999)).toStrictEqual([]);

        const atStart = findActiveVttCues(doc, 2.0);
        const atStartCached = findActiveVttCues(doc, 3.5);

        expect(atStartCached).toBe(atStart);
        expect(atStart.map((c) => c.lines[0]?.[0]?.text)).toStrictEqual([
            'First'
        ]);
        expect(Object.isFrozen(atStart)).toBe(true);

        const atOverlap = findActiveVttCues(doc, 5.0);

        expect(atOverlap.map((c) => c.lines[0]?.[0]?.text)).toStrictEqual([
            'First',
            'Overlap'
        ]);

        const atFirstEnd = findActiveVttCues(doc, 6.0);

        expect(atFirstEnd.map((c) => c.lines[0]?.[0]?.text)).toStrictEqual([
            'Overlap'
        ]);

        expect(findActiveVttCues(doc, 8.5)).toStrictEqual([]);
        expect(findActiveVttCues(doc, 20.0)).toStrictEqual([]);
    });
});

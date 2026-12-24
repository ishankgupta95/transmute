"use client";

import dynamic from "next/dynamic";
import { clientOnly } from "./client-only";

// Text/Data Formatters
const BcryptGeneratorUI = dynamic(() => import("./BcryptGeneratorUI").then((m) => ({ default: clientOnly(m.BcryptGeneratorUI) })), { loading: () => null });
const CsvMarkdownTableUI = dynamic(() => import("./CsvMarkdownTableUI").then((m) => ({ default: clientOnly(m.CsvMarkdownTableUI) })), { loading: () => null });
const ContactsCalendarCsvUI = dynamic(() => import("./ContactsCalendarCsvUI").then((m) => ({ default: clientOnly(m.ContactsCalendarCsvUI) })), { loading: () => null });
const JsonFormatterUI = dynamic(() => import("./JsonFormatterUI").then((m) => ({ default: clientOnly(m.JsonFormatterUI) })), { loading: () => null });
const JsonToCsvUI = dynamic(() => import("./JsonToCsvUI").then((m) => ({ default: clientOnly(m.JsonToCsvUI) })), { loading: () => null });
const CsvToJsonUI = dynamic(() => import("./CsvToJsonUI").then((m) => ({ default: clientOnly(m.CsvToJsonUI) })), { loading: () => null });
const SqlFormatterUI = dynamic(() => import("./SqlFormatterUI").then((m) => ({ default: clientOnly(m.SqlFormatterUI) })), { loading: () => null });
const MarkdownToHtmlUI = dynamic(() => import("./MarkdownToHtmlUI").then((m) => ({ default: clientOnly(m.MarkdownToHtmlUI) })), { loading: () => null });
const HtmlToMarkdownUI = dynamic(() => import("./HtmlToMarkdownUI").then((m) => ({ default: clientOnly(m.HtmlToMarkdownUI) })), { loading: () => null });
const XmlFormatterUI = dynamic(() => import("./XmlFormatterUI").then((m) => ({ default: clientOnly(m.XmlFormatterUI) })), { loading: () => null });
// One component for both YAML directions: `yaml-to-json` and `json-to-yaml`
// share the `yaml-json-converter` toolType and the page reads which way round
// to open off the registry, exactly as the image and audio pair pages do.
const YamlJsonConverterUI = dynamic(() => import("./YamlJsonConverterUI").then((m) => ({ default: clientOnly(m.YamlJsonConverterUI) })), { loading: () => null });
const YamlFormatterUI = dynamic(() => import("./YamlFormatterUI").then((m) => ({ default: clientOnly(m.YamlFormatterUI) })), { loading: () => null });
const JsonMinifyUI = dynamic(() => import("./JsonMinifyUI").then((m) => ({ default: clientOnly(m.JsonMinifyUI) })), { loading: () => null });
const SortDedupeLinesUI = dynamic(() => import("./SortDedupeLinesUI").then((m) => ({ default: clientOnly(m.SortDedupeLinesUI) })), { loading: () => null });
const XlsxToCsvUI = dynamic(() => import("./XlsxToCsvUI").then((m) => ({ default: clientOnly(m.XlsxToCsvUI) })), { loading: () => null });
const HarViewerUI = dynamic(() => import("./HarViewerUI").then((m) => ({ default: clientOnly(m.HarViewerUI) })), { loading: () => null });

// Encoders/Decoders
const Base64EncodeDecodeUI = dynamic(() => import("./Base64EncodeDecodeUI").then((m) => ({ default: clientOnly(m.Base64EncodeDecodeUI) })), { loading: () => null });
const UrlEncodeDecodeUI = dynamic(() => import("./UrlEncodeDecodeUI").then((m) => ({ default: clientOnly(m.UrlEncodeDecodeUI) })), { loading: () => null });
const JwtDecoderUI = dynamic(() => import("./JwtDecoderUI").then((m) => ({ default: clientOnly(m.JwtDecoderUI) })), { loading: () => null });
const HtmlEntityEncodeDecodeUI = dynamic(() => import("./HtmlEntityEncodeDecodeUI").then((m) => ({ default: clientOnly(m.HtmlEntityEncodeDecodeUI) })), { loading: () => null });
// `jwt-encoder` sits beside the decoder rather than inside it: signing needs a
// secret and the decoder takes nothing but a token, so the two surfaces share
// no control. `crlf-lf` mounts under the `line-endings` toolType — the slug is
// what people search for, the type is what the tool writes (CR too).
const JwtEncoderUI = dynamic(() => import("./JwtEncoderUI").then((m) => ({ default: clientOnly(m.JwtEncoderUI) })), { loading: () => null });
const CharsetConverterUI = dynamic(() => import("./CharsetConverterUI").then((m) => ({ default: clientOnly(m.CharsetConverterUI) })), { loading: () => null });
const CrlfLfUI = dynamic(() => import("./CrlfLfUI").then((m) => ({ default: clientOnly(m.CrlfLfUI) })), { loading: () => null });

// Generators
const UuidGeneratorUI = dynamic(() => import("./UuidGeneratorUI").then((m) => ({ default: clientOnly(m.UuidGeneratorUI) })), { loading: () => null });
const PasswordGeneratorUI = dynamic(() => import("./PasswordGeneratorUI").then((m) => ({ default: clientOnly(m.PasswordGeneratorUI) })), { loading: () => null });
const HashGeneratorUI = dynamic(() => import("./HashGeneratorUI").then((m) => ({ default: clientOnly(m.HashGeneratorUI) })), { loading: () => null });
const LoremIpsumGeneratorUI = dynamic(() => import("./LoremIpsumGeneratorUI").then((m) => ({ default: clientOnly(m.LoremIpsumGeneratorUI) })), { loading: () => null });
const QrCodeGeneratorUI = dynamic(() => import("./QrCodeGeneratorUI").then((m) => ({ default: clientOnly(m.QrCodeGeneratorUI) })), { loading: () => null });
// Three that look like modes of the rows above and are not. `hmac-generator`
// keys a hash; `file-checksum` hangs a comparison surface off the same digests
// `hash-generator` prints; `wifi-qr-code` draws the same squares as
// `qr-code-generator` over a payload with its own escaping rules.
const HmacGeneratorUI = dynamic(() => import("./HmacGeneratorUI").then((m) => ({ default: clientOnly(m.HmacGeneratorUI) })), { loading: () => null });
const FileChecksumUI = dynamic(() => import("./FileChecksumUI").then((m) => ({ default: clientOnly(m.FileChecksumUI) })), { loading: () => null });
const WifiQrCodeUI = dynamic(() => import("./WifiQrCodeUI").then((m) => ({ default: clientOnly(m.WifiQrCodeUI) })), { loading: () => null });

// CSS Tools
const ColorPickerUI = dynamic(() => import("./ColorPickerUI").then((m) => ({ default: clientOnly(m.ColorPickerUI) })), { loading: () => null });
const CssGradientGeneratorUI = dynamic(() => import("./CssGradientGeneratorUI").then((m) => ({ default: clientOnly(m.CssGradientGeneratorUI) })), { loading: () => null });
const BoxShadowGeneratorUI = dynamic(() => import("./BoxShadowGeneratorUI").then((m) => ({ default: clientOnly(m.BoxShadowGeneratorUI) })), { loading: () => null });

// Dev Utilities
const RegexTesterUI = dynamic(() => import("./RegexTesterUI").then((m) => ({ default: clientOnly(m.RegexTesterUI) })), { loading: () => null });
const CronExpressionGeneratorUI = dynamic(() => import("./CronExpressionGeneratorUI").then((m) => ({ default: clientOnly(m.CronExpressionGeneratorUI) })), { loading: () => null });
const TimestampConverterUI = dynamic(() => import("./TimestampConverterUI").then((m) => ({ default: clientOnly(m.TimestampConverterUI) })), { loading: () => null });
const TextDiffUI = dynamic(() => import("./TextDiffUI").then((m) => ({ default: clientOnly(m.TextDiffUI) })), { loading: () => null });
const TextCaseConverterUI = dynamic(() => import("./TextCaseConverterUI").then((m) => ({ default: clientOnly(m.TextCaseConverterUI) })), { loading: () => null });
const WordCounterUI = dynamic(() => import("./WordCounterUI").then((m) => ({ default: clientOnly(m.WordCounterUI) })), { loading: () => null });
const SubtitleConverterUI = dynamic(() => import("./SubtitleConverterUI").then((m) => ({ default: clientOnly(m.SubtitleConverterUI) })), { loading: () => null });
// The six reference and calculator pages. Every one of them takes no file at
// all — they compute from what you type — so each renders its own surface from
// the first paint rather than waiting on a drop zone.
const ChmodCalculatorUI = dynamic(() => import("./ChmodCalculatorUI").then((m) => ({ default: clientOnly(m.ChmodCalculatorUI) })), { loading: () => null });
const HttpStatusCodesUI = dynamic(() => import("./HttpStatusCodesUI").then((m) => ({ default: clientOnly(m.HttpStatusCodesUI) })), { loading: () => null });
const TimezoneConverterUI = dynamic(() => import("./TimezoneConverterUI").then((m) => ({ default: clientOnly(m.TimezoneConverterUI) })), { loading: () => null });
const ByteConverterUI = dynamic(() => import("./ByteConverterUI").then((m) => ({ default: clientOnly(m.ByteConverterUI) })), { loading: () => null });
const AspectRatioCalculatorUI = dynamic(() => import("./AspectRatioCalculatorUI").then((m) => ({ default: clientOnly(m.AspectRatioCalculatorUI) })), { loading: () => null });
const UrlParserUI = dynamic(() => import("./UrlParserUI").then((m) => ({ default: clientOnly(m.UrlParserUI) })), { loading: () => null });

// Archives. `create-zip` and `unzip-files` share `zip-tools.ts` but not a
// surface — one picks files and writes an index, the other reads an index and
// picks entries — and `extract-archive` is a third page rather than a mode of
// the second: it loads a WebAssembly libarchive to reach TAR, 7z, RAR and the
// compressed-tar family, and that engine is read-only by construction.
const CreateZipUI = dynamic(() => import("./CreateZipUI").then((m) => ({ default: clientOnly(m.CreateZipUI) })), { loading: () => null });
const UnzipFilesUI = dynamic(() => import("./UnzipFilesUI").then((m) => ({ default: clientOnly(m.UnzipFilesUI) })), { loading: () => null });
const ExtractArchiveUI = dynamic(() => import("./ExtractArchiveUI").then((m) => ({ default: clientOnly(m.ExtractArchiveUI) })), { loading: () => null });
// Codes, both directions. `barcode-generator` runs BWIPP over eleven
// symbologies with their own alphabets and check digits, which is not
// `qr-code-generator` with a picker on it; `qr-code-reader` goes the other way
// entirely and shares a LIB with `wifi-qr-code`, not a UI.
const BarcodeGeneratorUI = dynamic(() => import("./BarcodeGeneratorUI").then((m) => ({ default: clientOnly(m.BarcodeGeneratorUI) })), { loading: () => null });
const QrCodeReaderUI = dynamic(() => import("./QrCodeReaderUI").then((m) => ({ default: clientOnly(m.QrCodeReaderUI) })), { loading: () => null });
// Two document readers. `svg-optimizer` sits beside `xml-formatter` in kind —
// an SVG is XML — and `docx-to-markdown` feeds mammoth's HTML into the same
// turndown chain `html-to-markdown` configures, off a binary package instead
// of pasted text.
const SvgOptimizerUI = dynamic(() => import("./SvgOptimizerUI").then((m) => ({ default: clientOnly(m.SvgOptimizerUI) })), { loading: () => null });
const DocxToMarkdownUI = dynamic(() => import("./DocxToMarkdownUI").then((m) => ({ default: clientOnly(m.DocxToMarkdownUI) })), { loading: () => null });
const EncryptFileUI = dynamic(() => import("./EncryptFileUI").then((m) => ({ default: clientOnly(m.EncryptFileUI) })), { loading: () => null });
const ToExcelUI = dynamic(() => import("./ToExcelUI").then((m) => ({ default: clientOnly(m.ToExcelUI) })), { loading: () => null });
const JsonCompareUI = dynamic(() => import("./JsonCompareUI").then((m) => ({ default: clientOnly(m.JsonCompareUI) })), { loading: () => null });
const XmlToJsonUI = dynamic(() => import("./XmlToJsonUI").then((m) => ({ default: clientOnly(m.XmlToJsonUI) })), { loading: () => null });

export function BcryptGeneratorClient() {
  return <BcryptGeneratorUI />;
}

export function CsvMarkdownTableClient() {
  return <CsvMarkdownTableUI />;
}

export function VcfToCsvClient() {
  return <ContactsCalendarCsvUI kind="vcf" />;
}

export function IcsToCsvClient() {
  return <ContactsCalendarCsvUI kind="ics" />;
}

export function JsonFormatterClient() { return <JsonFormatterUI />; }
export function JsonToCsvClient() { return <JsonToCsvUI />; }
export function CsvToJsonClient() { return <CsvToJsonUI />; }
export function SqlFormatterClient() { return <SqlFormatterUI />; }
export function MarkdownToHtmlClient() { return <MarkdownToHtmlUI />; }
export function HtmlToMarkdownClient() { return <HtmlToMarkdownUI />; }
export function XmlFormatterClient() { return <XmlFormatterUI />; }
export function Base64EncodeDecodeClient() { return <Base64EncodeDecodeUI />; }
export function UrlEncodeDecodeClient() { return <UrlEncodeDecodeUI />; }
export function JwtDecoderClient() { return <JwtDecoderUI />; }
export function HtmlEntityEncodeDecodeClient() { return <HtmlEntityEncodeDecodeUI />; }
export function UuidGeneratorClient() { return <UuidGeneratorUI />; }
export function PasswordGeneratorClient() { return <PasswordGeneratorUI />; }
export function HashGeneratorClient() { return <HashGeneratorUI />; }
export function LoremIpsumGeneratorClient() { return <LoremIpsumGeneratorUI />; }
export function QrCodeGeneratorClient() { return <QrCodeGeneratorUI />; }
export function ColorPickerClient() { return <ColorPickerUI />; }
export function CssGradientGeneratorClient() { return <CssGradientGeneratorUI />; }
export function BoxShadowGeneratorClient() { return <BoxShadowGeneratorUI />; }
export function RegexTesterClient() { return <RegexTesterUI />; }
export function CronExpressionGeneratorClient() { return <CronExpressionGeneratorUI />; }
export function TimestampConverterClient() { return <TimestampConverterUI />; }
export function TextDiffClient() { return <TextDiffUI />; }
export function TextCaseConverterClient() { return <TextCaseConverterUI />; }
export function WordCounterClient() { return <WordCounterUI />; }
export function SubtitleConverterClient() { return <SubtitleConverterUI />; }
export function YamlJsonConverterClient() { return <YamlJsonConverterUI />; }
export function YamlFormatterClient() { return <YamlFormatterUI />; }
export function JsonMinifyClient() { return <JsonMinifyUI />; }
export function SortDedupeLinesClient() { return <SortDedupeLinesUI />; }
export function XlsxToCsvClient() { return <XlsxToCsvUI />; }
export function HarViewerClient() { return <HarViewerUI />; }
export function JwtEncoderClient() { return <JwtEncoderUI />; }
export function CharsetConverterClient() { return <CharsetConverterUI />; }
export function CrlfLfClient() { return <CrlfLfUI />; }
export function HmacGeneratorClient() { return <HmacGeneratorUI />; }
export function FileChecksumClient() { return <FileChecksumUI />; }
export function WifiQrCodeClient() { return <WifiQrCodeUI />; }
export function ChmodCalculatorClient() { return <ChmodCalculatorUI />; }
export function HttpStatusCodesClient() { return <HttpStatusCodesUI />; }
export function TimezoneConverterClient() { return <TimezoneConverterUI />; }
export function ByteConverterClient() { return <ByteConverterUI />; }
export function AspectRatioCalculatorClient() { return <AspectRatioCalculatorUI />; }
export function UrlParserClient() { return <UrlParserUI />; }
export function CreateZipClient() { return <CreateZipUI />; }
export function UnzipFilesClient() { return <UnzipFilesUI />; }
export function ExtractArchiveClient() { return <ExtractArchiveUI />; }
export function BarcodeGeneratorClient() { return <BarcodeGeneratorUI />; }
export function QrCodeReaderClient() { return <QrCodeReaderUI />; }
export function SvgOptimizerClient() { return <SvgOptimizerUI />; }
export function DocxToMarkdownClient() { return <DocxToMarkdownUI />; }

export function EncryptFileClient() {
  return <EncryptFileUI />;
}

export function CsvToExcelClient() {
  return <ToExcelUI from="csv" />;
}

export function JsonToExcelClient() {
  return <ToExcelUI from="json" />;
}

export function JsonCompareClient() {
  return <JsonCompareUI />;
}

export function XmlToJsonClient() {
  return <XmlToJsonUI />;
}

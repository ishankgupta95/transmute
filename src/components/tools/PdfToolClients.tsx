"use client";

import dynamic from "next/dynamic";
import { clientOnly } from "./client-only";
import type { Tool } from "@/data/tools";

const OcrPdfUI = dynamic(() => import("./OcrPdfUI").then((m) => ({ default: clientOnly(m.OcrPdfUI) })), { loading: () => null });
const MergePdfUI = dynamic(() => import("./MergePdfUI").then((m) => ({ default: clientOnly(m.MergePdfUI) })), { loading: () => null });
const SplitPdfUI = dynamic(() => import("./SplitPdfUI").then((m) => ({ default: clientOnly(m.SplitPdfUI) })), { loading: () => null });
const CompressPdfUI = dynamic(() => import("./CompressPdfUI").then((m) => ({ default: clientOnly(m.CompressPdfUI) })), { loading: () => null });
const PdfToJpgUI = dynamic(() => import("./PdfToJpgUI").then((m) => ({ default: clientOnly(m.PdfToJpgUI) })), { loading: () => null });
const ImagesToPdfUI = dynamic(() => import("./ImagesToPdfUI").then((m) => ({ default: clientOnly(m.ImagesToPdfUI) })), { loading: () => null });
const RotatePdfUI = dynamic(() => import("./RotatePdfUI").then((m) => ({ default: clientOnly(m.RotatePdfUI) })), { loading: () => null });
const AddPageNumbersUI = dynamic(() => import("./AddPageNumbersUI").then((m) => ({ default: clientOnly(m.AddPageNumbersUI) })), { loading: () => null });
const PdfPageReorderUI = dynamic(() => import("./PdfPageReorderUI").then((m) => ({ default: clientOnly(m.PdfPageReorderUI) })), { loading: () => null });
const ExtractPdfPagesUI = dynamic(() => import("./ExtractPdfPagesUI").then((m) => ({ default: clientOnly(m.ExtractPdfPagesUI) })), { loading: () => null });
const DeletePdfPagesUI = dynamic(() => import("./DeletePdfPagesUI").then((m) => ({ default: clientOnly(m.DeletePdfPagesUI) })), { loading: () => null });
const CropPdfUI = dynamic(() => import("./CropPdfUI").then((m) => ({ default: clientOnly(m.CropPdfUI) })), { loading: () => null });
const ChangePdfPageSizeUI = dynamic(() => import("./ChangePdfPageSizeUI").then((m) => ({ default: clientOnly(m.ChangePdfPageSizeUI) })), { loading: () => null });
const PdfResizerUI = dynamic(() => import("./PdfResizerUI").then((m) => ({ default: clientOnly(m.PdfResizerUI) })), { loading: () => null });
const PdfToTextUI = dynamic(() => import("./PdfToTextUI").then((m) => ({ default: clientOnly(m.PdfToTextUI) })), { loading: () => null });
const RecompressPdfImagesUI = dynamic(() => import("./RecompressPdfImagesUI").then((m) => ({ default: clientOnly(m.RecompressPdfImagesUI) })), { loading: () => null });
const ExtractPdfImagesUI = dynamic(() => import("./ExtractPdfImagesUI").then((m) => ({ default: clientOnly(m.ExtractPdfImagesUI) })), { loading: () => null });
const ProtectPdfUI = dynamic(() => import("./ProtectPdfUI").then((m) => ({ default: clientOnly(m.ProtectPdfUI) })), { loading: () => null });
const UnlockPdfUI = dynamic(() => import("./UnlockPdfUI").then((m) => ({ default: clientOnly(m.UnlockPdfUI) })), { loading: () => null });
const PdfPermissionsUI = dynamic(() => import("./PdfPermissionsUI").then((m) => ({ default: clientOnly(m.PdfPermissionsUI) })), { loading: () => null });
const RepairPdfUI = dynamic(() => import("./RepairPdfUI").then((m) => ({ default: clientOnly(m.RepairPdfUI) })), { loading: () => null });
const PdfEditorUI = dynamic(() => import("./PdfEditorUI").then((m) => ({ default: clientOnly(m.PdfEditorUI) })), { loading: () => null });
const WatermarkPdfUI = dynamic(() => import("./WatermarkPdfUI").then((m) => ({ default: clientOnly(m.WatermarkPdfUI) })), { loading: () => null });
const SignPdfUI = dynamic(() => import("./SignPdfUI").then((m) => ({ default: clientOnly(m.SignPdfUI) })), { loading: () => null });
const AddImageToPdfUI = dynamic(() => import("./AddImageToPdfUI").then((m) => ({ default: clientOnly(m.AddImageToPdfUI) })), { loading: () => null });
const RedactPdfUI = dynamic(() => import("./RedactPdfUI").then((m) => ({ default: clientOnly(m.RedactPdfUI) })), { loading: () => null });
const AnnotatePdfUI = dynamic(() => import("./AnnotatePdfUI").then((m) => ({ default: clientOnly(m.AnnotatePdfUI) })), { loading: () => null });
const FillPdfFormUI = dynamic(() => import("./FillPdfFormUI").then((m) => ({ default: clientOnly(m.FillPdfFormUI) })), { loading: () => null });
const FlattenPdfUI = dynamic(() => import("./FlattenPdfUI").then((m) => ({ default: clientOnly(m.FlattenPdfUI) })), { loading: () => null });
const RemoveMetadataUI = dynamic(() => import("./RemoveMetadataUI").then((m) => ({ default: clientOnly(m.RemoveMetadataUI) })), { loading: () => null });
const NupPdfUI = dynamic(() => import("./NupPdfUI").then((m) => ({ default: clientOnly(m.NupPdfUI) })), { loading: () => null });
const GrayscalePdfUI = dynamic(() => import("./GrayscalePdfUI").then((m) => ({ default: clientOnly(m.GrayscalePdfUI) })), { loading: () => null });
const ComparePdfUI = dynamic(() => import("./ComparePdfUI").then((m) => ({ default: clientOnly(m.ComparePdfUI) })), { loading: () => null });

export function OcrPdfClient() {
  return <OcrPdfUI />;
}

export function MergePdfClient() { return <MergePdfUI />; }
export function SplitPdfClient() { return <SplitPdfUI />; }
export function CompressPdfClient() { return <CompressPdfUI />; }
export function PdfToJpgClient({ tool }: { tool: Tool }) {
  return <PdfToJpgUI defaultFormat={tool.targetFormat ?? "jpeg"} />;
}
export function ImagesToPdfClient({ tool }: { tool: Tool }) {
  return <ImagesToPdfUI acceptFormats={tool.acceptFormats} />;
}
export function RotatePdfClient() { return <RotatePdfUI />; }
export function AddPageNumbersClient() { return <AddPageNumbersUI />; }
export function PdfPageReorderClient() { return <PdfPageReorderUI />; }
export function ExtractPdfPagesClient() { return <ExtractPdfPagesUI />; }
export function DeletePdfPagesClient() { return <DeletePdfPagesUI />; }
export function CropPdfClient() { return <CropPdfUI />; }
export function ChangePdfPageSizeClient() { return <ChangePdfPageSizeUI />; }
export function PdfResizerClient() { return <PdfResizerUI />; }
export function PdfToTextClient() { return <PdfToTextUI />; }
export function RecompressPdfImagesClient() { return <RecompressPdfImagesUI />; }
export function ExtractPdfImagesClient() { return <ExtractPdfImagesUI />; }
export function ProtectPdfClient() { return <ProtectPdfUI />; }
export function UnlockPdfClient() { return <UnlockPdfUI />; }
export function PdfPermissionsClient() { return <PdfPermissionsUI />; }
export function RepairPdfClient() { return <RepairPdfUI />; }
export function WatermarkPdfClient() { return <WatermarkPdfUI />; }
export function SignPdfClient() { return <SignPdfUI />; }
export function AddImageToPdfClient() { return <AddImageToPdfUI />; }
export function RedactPdfClient() { return <RedactPdfUI />; }
export function AnnotatePdfClient() { return <AnnotatePdfUI />; }
export function FillPdfFormClient() { return <FillPdfFormUI />; }
export function FlattenPdfClient() { return <FlattenPdfUI />; }
export function RemoveMetadataClient() { return <RemoveMetadataUI />; }
export function PdfEditorClient() { return <PdfEditorUI />; }

export function NupPdfClient() {
  return <NupPdfUI />;
}

export function GrayscalePdfClient() {
  return <GrayscalePdfUI />;
}

export function ComparePdfClient() {
  return <ComparePdfUI />;
}

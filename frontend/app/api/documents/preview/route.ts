import { NextRequest, NextResponse } from 'next/server';
import {
  ExportDocumentRequest,
  previewProcessedDocument,
} from '@/lib/server/exporter';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ExportDocumentRequest;
    const { payload, mediaType } = previewProcessedDocument(body);
    return new NextResponse(Buffer.from(payload), {
      status: 200,
      headers: { 'Content-Type': mediaType },
    });
  } catch (err) {
    console.error('Document preview failed:', err);
    return NextResponse.json(
      { detail: 'Could not generate the formatted preview.' },
      { status: 500 }
    );
  }
}

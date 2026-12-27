import { NextRequest, NextResponse } from 'next/server';
import {
  exportProcessedDocument,
  ExportDocumentRequest,
} from '@/lib/server/exporter';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ExportDocumentRequest;
    const { payload, mediaType, filename } = await exportProcessedDocument(body);
    return new NextResponse(Buffer.from(payload), {
      status: 200,
      headers: {
        'Content-Type': mediaType,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    console.error('Document export failed:', err);
    return NextResponse.json(
      { detail: 'Could not generate the exported document.' },
      { status: 500 }
    );
  }
}

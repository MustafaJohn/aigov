import { NextRequest, NextResponse } from 'next/server';
import { intakeFile } from '@/lib/server/parsers';
import { detectEntities } from '@/lib/server/detector';
import { storeSourceDocument } from '@/lib/server/sourceStore';

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { detail: 'No file provided.' },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const filename = file.name || 'unknown.txt';

    const docIR = await intakeFile(filename, bytes);
    storeSourceDocument(docIR.doc_id, filename, docIR.source.format, bytes);

    if (docIR.report.status === 'BLOCKED') {
      return NextResponse.json({
        ir: docIR,
        detection: {
          doc_id: docIR.doc_id,
          entities: [],
          total_entities: 0,
          entities_by_type: {},
          gdpr_summary: {},
        },
      });
    }

    const detection = detectEntities(docIR);
    return NextResponse.json({ ir: docIR, detection });
  } catch (err) {
    console.error('Document intake failed:', err);
    return NextResponse.json(
      { detail: 'The document could not be processed. Try another file or format.' },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { checkOutbound, OutboundCheckRequest } from '@/lib/server/guard';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as OutboundCheckRequest;
    return NextResponse.json(checkOutbound(body));
  } catch (err) {
    console.error('Outbound check failed:', err);
    return NextResponse.json(
      { detail: 'Could not run outbound guard check.' },
      { status: 500 }
    );
  }
}

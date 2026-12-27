import { NextResponse } from 'next/server';

export function GET() {
  return NextResponse.json({
    status: 'healthy',
    service: 'LegalTech AI Governance Gateway',
    version: '0.1.0',
  });
}

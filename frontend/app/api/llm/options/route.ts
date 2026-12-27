import { NextResponse } from 'next/server';
import { getAIOptions } from '@/lib/server/llm';

export function GET() {
  return NextResponse.json(getAIOptions());
}

import { NextRequest, NextResponse } from 'next/server';
import { checkInbound, checkOutbound } from '@/lib/server/guard';
import { executeLlmSummary, SummarizeRequest } from '@/lib/server/llm';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as SummarizeRequest;
    const activeEntities = body.active_entities || [];

    const outboundRes = checkOutbound({
      doc_id: 'server_check',
      protected_text: body.protected_text || '',
      active_entities: activeEntities,
      user_prompt: body.instructions || '',
    });
    const leakCount =
      outboundRes.leaked_items.length + outboundRes.prompt_leaks.length;

    const enableGuard =
      (process.env.ENABLE_OUTBOUND_GUARD || 'true').trim().toLowerCase() !==
      'false';

    if (enableGuard) {
      if (!outboundRes.passed) {
        const found = [
          ...outboundRes.leaked_items,
          ...outboundRes.prompt_leaks.map((p) => `${p} (in your instruction)`),
        ];
        const suffix =
          found.length > 4 ? ` and ${found.length - 4} more.` : '.';
        return NextResponse.json({
          success: false,
          summary: '',
          tier: body.tier || 'demo',
          model: '',
          outbound_leak_count: leakCount,
          inbound_warnings: [],
          error: `${outboundRes.explanation} Still visible: ${found.slice(0, 4).join('; ')}${suffix}`,
        });
      }

      if (
        outboundRes.review_items.length > 0 &&
        !body.acknowledged_review_items
      ) {
        const suffix =
          outboundRes.review_items.length > 4
            ? ` and ${outboundRes.review_items.length - 4} more.`
            : '.';
        return NextResponse.json({
          success: false,
          summary: '',
          tier: body.tier || 'demo',
          model: '',
          outbound_leak_count: leakCount,
          inbound_warnings: [],
          error: `${outboundRes.explanation} Please confirm these are fine to send: ${outboundRes.review_items.slice(0, 4).join('; ')}${suffix}`,
        });
      }
    }

    const allowSelection =
      (process.env.ALLOW_CLIENT_TIER_SELECTION || 'true')
        .trim()
        .toLowerCase() === 'true';
    const requestedTier = (body.tier || 'demo').toLowerCase();
    if (!allowSelection && requestedTier !== 'demo') {
      return NextResponse.json({
        success: false,
        summary: '',
        tier: requestedTier,
        model: '',
        outbound_leak_count: leakCount,
        inbound_warnings: [],
        error: 'Client AI tier selection is disabled by administrator policy.',
      });
    }

    const response = await executeLlmSummary(body);
    response.outbound_leak_count = leakCount;
    if (response.success && response.summary) {
      response.inbound_warnings = checkInbound(response.summary, activeEntities);
    }
    return NextResponse.json(response);
  } catch (err) {
    console.error('Summarize request failed:', err);
    return NextResponse.json(
      { detail: 'Could not complete the AI request.' },
      { status: 500 }
    );
  }
}

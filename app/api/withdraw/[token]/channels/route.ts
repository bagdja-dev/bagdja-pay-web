import { NextRequest, NextResponse } from 'next/server';
import { proxyToPayment } from '../../../../../src/lib/server/payment-proxy';
import { sessionPath } from '../../../../../src/lib/server/withdraw-session';

export async function GET(
  request: NextRequest,
  { params }: { params: { token: string } },
) {
  const payoutAccountId = request.nextUrl.searchParams.get('payoutAccountId')?.trim();
  const amount = request.nextUrl.searchParams.get('amount')?.trim();
  if (!payoutAccountId || !amount) {
    return NextResponse.json(
      { message: 'payoutAccountId and amount are required' },
      { status: 400 },
    );
  }

  const query = new URLSearchParams({ payoutAccountId, amount });
  const path = sessionPath(params.token, `/channels?${query.toString()}`);
  if (typeof path !== 'string') return path;
  return proxyToPayment(request, path);
}

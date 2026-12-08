import { NextRequest, NextResponse } from 'next/server';
import { proxyToPayment, readJsonBody, requestOrigin } from '../../../../src/lib/server/payment-proxy';

const MIN_TOPUP = 10_000;
const MAX_TOPUP = 100_000_000;

/**
 * Buat checkout top-up dompet personal, lalu kembali ke /wallet.
 * `/console/me/topups` memvalidasi URL kembali terhadap redirect URI app
 * Console di bagdja-auth — origin pay-web wajib terdaftar di sana.
 */
export async function POST(request: NextRequest) {
  const body = (await readJsonBody(request)) as { amount?: unknown; lang?: unknown } | undefined;
  const amount = Number(body?.amount);
  if (!Number.isSafeInteger(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) {
    return NextResponse.json(
      { code: 'TOPUP_AMOUNT_INVALID', message: `Amount must be between ${MIN_TOPUP} and ${MAX_TOPUP}` },
      { status: 400 },
    );
  }
  const lang = typeof body?.lang === 'string' && /^[a-z]{2}$/.test(body.lang) ? body.lang : 'id';
  const walletUrl = `${requestOrigin(request)}/wallet?lang=${lang}`;
  return proxyToPayment(request, '/console/me/topups', {
    method: 'POST',
    body: {
      amount,
      currency: 'IDR',
      successRedirectUrl: `${walletUrl}&topup=success`,
      failureRedirectUrl: `${walletUrl}&topup=failure`,
      metadata: { purpose: 'pay-web-wallet-topup' },
    },
  });
}

import { NextRequest } from 'next/server';
import { proxyToPayment, readJsonBody, requestOrigin } from '../../../../src/lib/server/payment-proxy';

/**
 * Buka sesi penarikan dompet personal untuk user login, lalu halaman
 * /withdraw yang sudah ada menangani rekening, PIN, dan pengajuan.
 * Seperti top-up, URL kembali wajib berorigin redirect URI app Console.
 */
export async function POST(request: NextRequest) {
  const body = (await readJsonBody(request)) as { lang?: unknown } | undefined;
  const lang = typeof body?.lang === 'string' && /^[a-z]{2}$/.test(body.lang) ? body.lang : 'id';
  const walletUrl = `${requestOrigin(request)}/wallet?lang=${lang}`;
  return proxyToPayment(request, '/console/me/withdrawal-sessions', {
    method: 'POST',
    body: {
      currency: 'IDR',
      returnUrl: `${walletUrl}&withdrawal=complete`,
      cancelUrl: walletUrl,
    },
  });
}

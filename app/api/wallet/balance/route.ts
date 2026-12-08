import { NextRequest } from 'next/server';
import { proxyToPayment } from '../../../../src/lib/server/payment-proxy';

/** Daftar dompet personal user login (saldo, tertahan, sedang ditarik). */
export async function GET(request: NextRequest) {
  return proxyToPayment(request, '/wallets/me');
}

import { NextRequest } from 'next/server';
import { proxyToPayment } from '../../../../src/lib/server/payment-proxy';

function positiveInt(value: string | null, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

/**
 * Mutasi dompet personal user login, terbaru dulu. Memakai endpoint
 * `/console/me/wallet-transactions` (token user) — hanya dompet milik
 * user di token yang bisa dibaca.
 */
export async function GET(request: NextRequest) {
  const page = positiveInt(request.nextUrl.searchParams.get('page'), 1, 10_000);
  const size = positiveInt(request.nextUrl.searchParams.get('size'), 20, 50);
  const query = new URLSearchParams({ page: String(page), size: String(size), currency: 'IDR' });
  return proxyToPayment(request, `/console/me/wallet-transactions?${query.toString()}`);
}

import { Pool } from 'undici';

/**
 * Cliente HTTP/1.1 com pool de conexões keep-alive (undici). Sem keep-alive, cada chamada entre serviços
 * pagaria um handshake TCP, o que penalizaria os microsserviços por um detalhe de configuração, não pela arquitetura.
 */
export class HttpJsonClient {
  private readonly pool: Pool;

  constructor(baseUrl: string, connections: number, private readonly timeoutMs: number) {
    this.pool = new Pool(baseUrl, { connections, keepAliveTimeout: 30_000 });
  }

  async post<T>(path: string, body: unknown): Promise<{ status: number; body: T | undefined }> {
    const res = await this.pool.request({
      method: 'POST',
      path,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      headersTimeout: this.timeoutMs,
      bodyTimeout: this.timeoutMs,
    });
    const text = await res.body.text();
    return { status: res.statusCode, body: text ? (JSON.parse(text) as T) : undefined };
  }

  close(): Promise<void> {
    return this.pool.close();
  }
}

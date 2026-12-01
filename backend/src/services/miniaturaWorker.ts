import { getPool, BANCOS_PERMITIDOS } from '../config/database';
import { bancoStorage } from '../config/bancoContext';
import { cabecalhoS3, lerS3, resolveBucket, s3Keys, salvarMiniatura } from './s3Service';
import { keyMiniatura } from '../utils/miniatura';

/**
 * Rotina de miniaturas: a cada INTERVALO_MS confere as fotos dos leilões ativos e gera a
 * miniatura que falta ou que ficou velha. Cobre as fotos antigas e as que o Delphi envia
 * (ele não gera miniatura). O upload pelo Leiloes2026 já gera na hora; aqui é só o que escapou.
 *
 * Bancos: MINIATURA_BANCOS no .env (separados por vírgula), padrão só o da Macedo, que é o
 * site que usa as miniaturas por enquanto.
 */
const INTERVALO_MS = 10 * 60_000;
const PRIMEIRA_EXECUCAO_MS = 30_000;
const PARALELO = 6;

let rodando = false;
let timer: NodeJS.Timeout | null = null;

function bancosComMiniatura(): string[] {
  const lista = (process.env.MINIATURA_BANCOS ?? 'MacedoLeiloes').split(',').map((b) => b.trim()).filter(Boolean);
  return lista.filter((b) => BANCOS_PERMITIDOS.includes(b));
}

export function iniciarRotinaMiniaturas() {
  if (timer || process.env.MINIATURA_DESLIGADA === 'S') return;
  setTimeout(() => { void ciclo(); }, PRIMEIRA_EXECUCAO_MS).unref();
  timer = setInterval(() => { void ciclo(); }, INTERVALO_MS);
  timer.unref();
  console.log(`[Miniatura] rotina iniciada (${bancosComMiniatura().join(', ')})`);
}

async function ciclo() {
  if (rodando) return;
  rodando = true;
  try {
    for (const banco of bancosComMiniatura()) {
      await bancoStorage.run(banco, () => processarBanco(banco)).catch((err) => {
        console.error(`[Miniatura] erro (${banco}):`, err?.message || err);
      });
    }
  } finally {
    rodando = false;
  }
}

/** Keys originais (capas e fotos de lote) dos leilões ativos. */
async function keysDosLeiloesAtivos(): Promise<string[]> {
  const pool = await getPool();
  const leiloes = (await pool.request().query(`SELECT ID FROM Leiloes WHERE ATIVOX = 'S'`)).recordset.map((r) => Number(r.ID));
  if (!leiloes.length) return [];
  const lista = leiloes.join(',');

  let lotes: Array<{ ID: number; ID_DUPLICADO: number }>;
  try {
    lotes = (await pool.request().query(
      `SELECT ID, ISNULL(ID_DUPLICADO, 0) AS ID_DUPLICADO FROM Lotes WHERE IDLEILAO IN (${lista})`
    )).recordset;
  } catch {
    // banco sem a coluna ID_DUPLICADO
    lotes = (await pool.request().query(`SELECT ID, 0 AS ID_DUPLICADO FROM Lotes WHERE IDLEILAO IN (${lista})`)).recordset;
  }

  const keys = new Set<string>();
  for (const id of leiloes) {
    keys.add(s3Keys.leilaoMobile(id));
    keys.add(s3Keys.leilaoDesktop(id));
  }
  for (const lote of lotes) {
    // Lote duplicado mostra as fotos do lote de origem
    for (const id of [lote.ID, lote.ID_DUPLICADO].filter((x) => x > 0)) {
      for (const n of [1, 2, 3, 4] as const) keys.add(s3Keys.loteImagem(id, n));
    }
  }
  return [...keys];
}

async function processarBanco(banco: string) {
  const bucket = await resolveBucket();
  const keys = await keysDosLeiloesAtivos();
  let geradas = 0;
  let falhas = 0;

  const fila = [...keys];
  const trabalhador = async () => {
    for (let key = fila.shift(); key; key = fila.shift()) {
      try {
        const original = await cabecalhoS3(bucket, key);
        if (!original) continue; // lote sem essa foto
        const mini = await cabecalhoS3(bucket, keyMiniatura(key));
        if (mini && mini.metadata['origem-etag'] === original.etag) continue;
        await salvarMiniatura(bucket, key, await lerS3(bucket, key), original.etag);
        geradas++;
      } catch (err: any) {
        falhas++;
        console.error(`[Miniatura] ${banco} ${key}:`, err?.message || err);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALELO }, trabalhador));

  if (geradas || falhas) console.log(`[Miniatura] ${banco}: ${geradas} geradas, ${falhas} falhas, ${keys.length} conferidas`);
}

/** Para rodar à mão (script de carga inicial): processa os bancos uma vez. */
export async function rodarMiniaturasUmaVez() {
  await ciclo();
}

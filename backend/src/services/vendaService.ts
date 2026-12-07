import { getPool, sql } from '../config/database';
import { pesoLoteEhTotal, kgDaParte } from '../utils/pesoLote';
import { getBanco } from '../config/bancoContext';
import { garantirColunaAvalistaObrigatorio } from './leilaoService';
import { ehParcelaDaLeiloeira, existeTabela, SQL_COLUNAS_GRUPOS } from './conciliacao/devidoService';
import { exigirSemBaixasDeCobranca, fotografarParcelas, remapearParcelas } from './cobranca/protecaoParcelas';

// ─── helpers ────────────────────────────────────────────────────────────────

// Colunas DATE-only do SQL Server chegam como meia-noite UTC. Usar getters/setters
// locais aqui (getMonth/setFullYear) reinterpreta esse instante no fuso do servidor
// (America/Sao_Paulo, UTC-3) e recua um dia antes de fazer a conta do mês — em
// cadeias de incMonth (parcelas SALPAR, uma chamada em cima da anterior) esse
// desvio composto chega a pular o mês de fevereiro inteiro. Precisa operar em UTC.
function incMonth(date: Date, months = 1): Date {
  const d = new Date(date);
  const targetMonth = d.getUTCMonth() + months;
  const year  = d.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const day   = d.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  d.setUTCFullYear(year, month, Math.min(day, lastDay));
  return d;
}

function ord2(n: number, total: number): string {
  const a = n <= 9 ? `0${n}` : `${n}`;
  const b = String(total);
  return `${a}/${b}`;
}

// ─── tipos ──────────────────────────────────────────────────────────────────

export interface FiltrosListagem {
  busca?: string;
  tipoBusca?: string; // 'todos'|'codigo'|'boleto'|'lote'|'leilao'|'comprador'|'vendedor'
  idLeilao?: number;
}

export interface DadosMovimento {
  idLeilao: number;
  codnot: string;
  defesa?: 'S' | 'N';
}

export interface DadosLote {
  idLote: number;
  qtdxxx: number;
  vlrpar: number;
  vlrtot: number;
  vlrdes: number;
  qtdpar: number;
  comiss?: number;
  comissVendedor?: number;
}

export interface DadosComprador {
  idCli: number;
  idCondPagto: number;
  percen: number;
  formaPagamento: string | null;
  idPropriedade?: number | null;
  idPisteiro?: number | null;
  tipoDescontoFidelidade?: 'P' | 'V' | null;
  descontoFidelidade?: number;
  /** Crédito do comprador (R$) abatido da compra, como a Fidelidade (MOVIMENTO_COMPRADOR.VALOR_CREDITO) */
  valorCredito?: number;
}

export interface GerarParcelasParams {
  pMovimento: number;
  pCliente: number;
  pCondicaoPagto: number;
  pLeilao: number;
  pClienteVendedor: number;
  pLote: number;       // LOTES.ID — usado pra ler a condição de pagto do lote e como CODLOT
  pIdMovLote: number;  // MOVIMENTO_LOTE.ID — FK real de MOVIMENTO_PARCELAMENTO.IDMOVLOTE
  pLoteNumero: string;
  pDataBase: string;       // 'YYYY-MM-DD'
  pDataLeilao: string;     // 'YYYY-MM-DD'
  pValorOriginal: number;
  pPercentual: number;
  pValorDesconto: number;
  pValorPagar: number;
  pInvertQtd: number;
  pInvertValor: number;
  pTipoDescontoFidelidade?: 'P' | 'V' | null;
  pDescontoFidelidade?: number;
  /** Crédito do comprador em R$ (VALOR_CREDITO), abatido depois da Fidelidade */
  pValorCredito?: number;
}

// ─── listagem ───────────────────────────────────────────────────────────────

export async function listarVendas(filtros: FiltrosListagem) {
  const pool = await getPool();
  const req  = pool.request();
  let where = 'WHERE V.ID > 0';

  const { busca, tipoBusca, idLeilao } = filtros;

  if (tipoBusca === 'codigo' && busca) {
    req.input('busca', sql.VarChar, busca);
    where += ' AND V.ID = @busca';
  } else if (tipoBusca === 'boleto' && busca) {
    req.input('busca', sql.VarChar, busca);
    where += ' AND V.CODNOT = @busca';
  } else if (tipoBusca === 'lote' && busca) {
    req.input('busca', sql.VarChar, busca);
    where += ' AND V.LOTEXX = @busca';
  } else if (tipoBusca === 'comprador' && busca) {
    req.input('busca', sql.VarChar, `%${busca}%`);
    where += ' AND V.NOMEXX LIKE @busca';
  } else if (tipoBusca === 'vendedor' && busca) {
    req.input('busca', sql.VarChar, `%${busca}%`);
    where += ' AND CV.NOMEXX LIKE @busca';
  } else if (tipoBusca === 'leilao' && idLeilao) {
    req.input('idLeilao', sql.Int, idLeilao);
    where += ' AND V.IDLEILAO = @idLeilao';
  }

  await garantirColunasPagamentoParcelas();
  const r = await req.query(`
    SELECT V.*, L.LEILAO, CV.NOMEXX AS NOME_VENDEDOR,
           PG.PAGO_PARA, PG.DATA_PAGAMENTO_PARCELAS, PG.PAGO_PARA_COMISSAO, PG.DATA_PAGAMENTO_COMISSAO
    FROM VWVendas V
    LEFT JOIN Leiloes L ON L.ID = V.IDLEILAO
    LEFT JOIN LOTES LOV ON LOV.ID = V.IDLOTE
    LEFT JOIN CLIENTES CV ON CV.ID = LOV.CODVEN
    OUTER APPLY (
      SELECT TOP 1 MC.PAGO_PARA, MC.DATA_PAGAMENTO_PARCELAS, MC.PAGO_PARA_COMISSAO, MC.DATA_PAGAMENTO_COMISSAO
      FROM MOVIMENTO_COMPRADOR MC WHERE MC.IDMOV = V.ID AND MC.IDCLI = V.IDCLI
    ) PG
    ${where}
    ORDER BY V.DATLAN DESC, V.ID DESC
  `);

  return r.recordset.map((row: any) => ({
    id:           row.ID,
    idLeilao:     row.IDLEILAO,
    leilao:       row.LEILAO,
    codnot:       row.CODNOT,
    datlan:       row.DATLAN,
    defesa:       row.DEFESA,
    idLote:       row.IDLOTE,
    lotexx:       row.LOTEXX,
    deslot:       row.DESLOT,
    idcli:        Number(row.IDCLI),
    nomexx:       row.NOMEXX,
    nomeVendedor: row.NOME_VENDEDOR,
    qtdxxx:       row.QTDXXX,
    vlrpar:       row.VLRPAR,
    // VLRTOT vem de Movimento_Lote (valor do lote inteiro) — quando o lote é
    // rateado entre vários compradores, cada linha do view repete o mesmo
    // VLRTOT, parecendo um valor duplicado. VALORORIGINAL é a parte de cada
    // comprador (já vem certo mesmo sem rateio) e é o que a listagem exibe.
    vlrtot:       row.VALORORIGINAL ?? row.VLRTOT,
    status:       row.STATUS,
    stComissao:   row.ST_COMISSAO,
    stParcela:    row.ST_PARCELA,
    stContrato:   row.ST_CONTRATO,
    stEmbarque:   row.ST_EMBARQUE,
    formaPagamento: row.FORMA_PAGAMENTO,
    pagoPara:     row.PAGO_PARA,
    dataPagamentoParcelas: row.DATA_PAGAMENTO_PARCELAS,
    pagoParaComissao:      row.PAGO_PARA_COMISSAO,
    dataPagamentoComissao: row.DATA_PAGAMENTO_COMISSAO,
    // resumo de quanto vai pra conta da leiloeira e do vendedor, no Encaminhamento
    valorPagar:            row.VALORPAGAR,
    valorComissao:         row.VALORCOMISSAO,
    valorComissaoVendedor: row.VALORCOMISSAOVENDEDOR,
  }));
}

// ─── movimento (cabeçalho) ───────────────────────────────────────────────────

export async function criarMovimento(d: DadosMovimento): Promise<number> {
  const pool = await getPool();

  // Usa a data do leilão como DATLAN (mesmo comportamento do Delphi)
  const lRes = await pool.request()
    .input('id', sql.Int, d.idLeilao)
    .query(`SELECT ISNULL(DATLEI, CAST(GETDATE() AS DATE)) AS DATLAN FROM LEILOES WHERE ID=@id`);
  const datlan: Date = lRes.recordset[0]?.DATLAN ?? new Date();

  const r = await pool.request()
    .input('idLeilao', sql.Int,     d.idLeilao)
    .input('codnot',   sql.VarChar, d.codnot)
    .input('datlan',   sql.Date,    datlan)
    .input('defesa',   sql.Char,    d.defesa || 'S')
    .query(`
      INSERT INTO MOVIMENTO (IDLEILAO, CODNOT, DATLAN, DEFESA)
      OUTPUT INSERTED.ID
      VALUES (@idLeilao, @codnot, @datlan, @defesa)
    `);
  return r.recordset[0].ID;
}

export async function atualizarMovimento(id: number, d: DadosMovimento): Promise<void> {
  const pool = await getPool();
  await pool.request()
    .input('id',       sql.Int,     id)
    .input('idLeilao', sql.Int,     d.idLeilao)
    .input('codnot',   sql.VarChar, d.codnot)
    .input('defesa',   sql.Char,    d.defesa || 'S')
    .query(`UPDATE MOVIMENTO SET IDLEILAO=@idLeilao, CODNOT=@codnot, DEFESA=@defesa WHERE ID=@id`);
}

export async function buscarMovimento(id: number) {
  const pool = await getPool();
  const r = await pool.request()
    .input('id', sql.Int, id)
    .query(`
      SELECT M.*, L.LEILAO, L.DATLEI, L.CONDIC, L.COMCOM, L.COMVEN, L.DATA_SALDO,
             CP.QTDPAR
      FROM MOVIMENTO M
      LEFT JOIN LEILOES L ON L.ID = M.IDLEILAO
      LEFT JOIN CONDICAOPAGTOS CP ON CP.ID = L.CONDIC
      WHERE M.ID = @id
    `);
  if (!r.recordset.length) return null;
  const row = r.recordset[0];
  return {
    id:         row.ID,
    idLeilao:   row.IDLEILAO,
    codnot:     row.CODNOT,
    datlan:     row.DATLAN,
    defesa:     row.DEFESA,
    leilao:     row.LEILAO,
    datlei:     row.DATLEI,
    condic:     row.CONDIC,
    comcom:     row.COMCOM,
    comven:     row.COMVEN,
    qtdpar:     row.QTDPAR,
    dataSaldo:  row.DATA_SALDO,
  };
}

export async function excluirVenda(id: number): Promise<void> {
  await exigirSemBaixasDeCobranca({ idMov: id });
  const pool = await getPool();
  await pool.request().input('id', sql.Int, id)
    .query(`DELETE FROM DESPESAS WHERE IDMOVCOMPRADOR IN (SELECT ID FROM MOVIMENTO_COMPRADOR WHERE IDMOV=@id)`);
  await pool.request().input('id', sql.Int, id)
    .query(`DELETE FROM MOVIMENTO_PARCELAMENTO WHERE IDMOV=@id`);
  await pool.request().input('id', sql.Int, id)
    .query(`DELETE FROM MOVIMENTO_COMPRADOR WHERE IDMOV=@id`);
  await pool.request().input('id', sql.Int, id)
    .query(`DELETE FROM MOVIMENTO_LOTE WHERE IDMOV=@id`);
  await pool.request().input('id', sql.Int, id)
    .query(`DELETE FROM MOVIMENTO WHERE ID=@id`);
}

// ─── lotes disponíveis ───────────────────────────────────────────────────────

/**
 * Um lote com QTDANIMAIS preenchido (quantidade total de animais que o
 * compõem) pode ser vendido em vendas separadas até esgotar essa
 * quantidade (ex.: lote de 10 animais, um comprador leva 5, outro leva os
 * 5 restantes numa venda diferente) — continua "disponível" enquanto a
 * soma vendida (MOVIMENTO_LOTE.QTDXXX de todas as vendas desse lote) for
 * menor que o total. Lotes sem QTDANIMAIS preenchido mantêm o
 * comportamento antigo: somem da lista assim que qualquer venda existir
 * (não dá pra saber "quanto resta" sem saber o total).
 * Agrega direto em MOVIMENTO_LOTE (não via VWVendas) porque VWVendas
 * multiplica a linha por comprador quando o lote é rateado — somar por ali
 * contaria o mesmo QTDXXX várias vezes.
 */
export async function lotesDisponiveis(idLeilao: number) {
  const pool = await getPool();
  const r = await pool.request()
    .input('idLeilao', sql.Int, idLeilao)
    .query(`
      SELECT L.*, C.NOMEXX, R.DESCRICAO AS DESCRICAORACA, R.ESPECIES, R.RACA,
             CP.DESFIN AS CONDICAO_DESFIN, CP.QTDPAR AS CONDICAO_QTDPAR, ISNULL(MLV.QTD_VENDIDA, 0) AS QTD_VENDIDA
      FROM LOTES L
      LEFT JOIN CLIENTES C   ON C.ID = L.CODVEN
      LEFT JOIN RACAS R      ON R.ID = L.RACAXX
      LEFT JOIN CONDICAOPAGTOS CP ON CP.ID = L.CONDIC
      LEFT JOIN (
        SELECT IDLOTE, SUM(ISNULL(QTDXXX, 0)) AS QTD_VENDIDA
        FROM MOVIMENTO_LOTE
        GROUP BY IDLOTE
      ) MLV ON MLV.IDLOTE = L.ID
      WHERE L.IDLEILAO = @idLeilao
        AND (
          MLV.QTD_VENDIDA IS NULL
          OR (L.QTDANIMAIS IS NOT NULL AND MLV.QTD_VENDIDA < L.QTDANIMAIS)
        )
      ORDER BY TRY_CAST(L.ORDEM AS INT), L.ORDEM
    `);
  return r.recordset.map((row: any) => ({
    id:          row.ID,
    lotexx:      row.LOTEXX,
    deslot:      row.DESLOT,
    rpxxx:       row.RPXXX,
    sbbxxx:      row.SBBXXX,
    pesoxx:      row.PESOXX,
    codven:      row.CODVEN,
    nomeVendedor: row.NOMEXX,
    pelagem:     row.PELAGE,
    datnas:      row.DATNAS,
    racaxx:      row.RACAXX,
    descricaoRaca: row.DESCRICAORACA,
    especies:    row.ESPECIES,
    raca:        row.RACA,
    condic:      row.CONDIC,
    condicaoDesfin: row.CONDICAO_DESFIN,
    condicaoQtdpar: row.CONDICAO_QTDPAR,
    comcom:      row.COMCOM,
    comven:      row.COMVEN,
    vlrins:      row.VLRINS,
    filiacoa:    row.FILIACAO,
    ordem:       row.ORDEM,
    obslot:      row.OBSLOT,
    qtdAnimais:  row.QTDANIMAIS,
    qtdVendida:  row.QTD_VENDIDA,
    qtdRestante: row.QTDANIMAIS != null ? row.QTDANIMAIS - row.QTD_VENDIDA : undefined,
  }));
}

// ─── lote do movimento ───────────────────────────────────────────────────────

export async function salvarLote(idMov: number, d: DadosLote, datlan: string): Promise<number> {
  const pool = await getPool();
  const existe = await pool.request()
    .input('idMov', sql.Int, idMov)
    .query(`SELECT ID FROM MOVIMENTO_LOTE WHERE IDMOV=@idMov`);

  if (existe.recordset.length) {
    const idLoteRow = existe.recordset[0].ID;
    await pool.request()
      .input('id',             sql.Int,     idLoteRow)
      .input('idLote',         sql.Int,     d.idLote)
      .input('qtdxxx',         sql.Decimal, d.qtdxxx)
      .input('qtdpar',         sql.VarChar, String(d.qtdpar ?? 1))
      .input('vlrpar',         sql.Decimal(18, 2), d.vlrpar)
      .input('vlrtot',         sql.Decimal(18, 2), d.vlrtot)
      .input('vlrdes',         sql.Decimal(18, 2), d.vlrdes)
      .input('comiss',         sql.Decimal(18, 2), d.comiss || 0)
      .input('comissVendedor', sql.Decimal(18, 2), d.comissVendedor || 0)
      .input('datlan',         sql.Date,    datlan)
      .query(`
        -- trocar o lote da venda leva junto o número e o vendedor do lote escolhido
        -- (sem lote encontrado, mantém os que já estavam gravados)
        UPDATE MOVIMENTO_LOTE
        SET IDLOTE=@idLote, QTDXXX=@qtdxxx, QTDPAR=@qtdpar, VLRPAR=@vlrpar, VLRTOT=@vlrtot,
            VLRDES=@vlrdes, COMISS=@comiss,
            COMISS_VENDEDOR=@comissVendedor, DATLAN=@datlan,
            LOTEXX = ISNULL((SELECT LOTEXX FROM LOTES WHERE ID=@idLote), LOTEXX),
            CODVEN = ISNULL((SELECT CAST(CODVEN AS VARCHAR(20)) FROM LOTES WHERE ID=@idLote), CODVEN)
        WHERE ID=@id
      `);
    return idLoteRow;
  }

  // busca lotexx para gravar
  const loteInfo = await pool.request()
    .input('idLote', sql.Int, d.idLote)
    .query(`SELECT LOTEXX, CODVEN FROM LOTES WHERE ID=@idLote`);
  const lotexx = loteInfo.recordset[0]?.LOTEXX ?? '';
  const codven = loteInfo.recordset[0]?.CODVEN ?? null;

  const r = await pool.request()
    .input('idMov',          sql.Int,     idMov)
    .input('idLote',         sql.Int,     d.idLote)
    .input('lotexx',         sql.VarChar, lotexx)
    .input('codven',         sql.Int,     codven)
    .input('qtdxxx',         sql.Decimal, d.qtdxxx)
    .input('qtdpar',         sql.Int,     d.qtdpar || 1)
    .input('vlrpar',         sql.Decimal(18, 2), d.vlrpar)
    .input('vlrtot',         sql.Decimal(18, 2), d.vlrtot)
    .input('vlrdes',         sql.Decimal(18, 2), d.vlrdes)
    .input('comiss',         sql.Decimal(18, 2), d.comiss || 0)
    .input('comissVendedor', sql.Decimal(18, 2), d.comissVendedor || 0)
    .input('datlan',         sql.Date,    datlan)
    .query(`
      INSERT INTO MOVIMENTO_LOTE (IDMOV,IDLOTE,LOTEXX,CODVEN,QTDXXX,QTDPAR,VLRPAR,VLRTOT,VLRDES,COMISS,COMISS_VENDEDOR,DATLAN)
      OUTPUT INSERTED.ID
      VALUES (@idMov,@idLote,@lotexx,@codven,@qtdxxx,@qtdpar,@vlrpar,@vlrtot,@vlrdes,@comiss,@comissVendedor,@datlan)
    `);
  return r.recordset[0].ID;
}

export async function buscarLoteMovimento(idMov: number) {
  const pool = await getPool();
  const r = await pool.request()
    .input('idMov', sql.Int, idMov)
    .query(`
      SELECT
        ML.ID, ML.IDMOV, ML.IDLOTE, ML.DATLAN,
        ML.VLRPAR, ML.QTDPAR, ML.VLRTOT, ML.COMISS, ML.VLRDES,
        ML.QTDXXX, ML.CODVEN AS CODVEN_ML, ML.LOTEXX AS LOTEXX_ML,
        ML.COMISS_VENDEDOR,
        L.LOTEXX, L.DESLOT, L.RPXXX, L.SBBXXX, L.PESOXX,
        L.PELAGE, L.DATNAS, L.RACAXX, L.CODVEN, L.QTDANIMAIS,
        L.CONDIC, L.COMCOM, L.COMVEN, CP.QTDPAR AS CONDICAO_QTDPAR,
        C.NOMEXX AS NOME_VENDEDOR,
        R.DESCRICAO AS DESCRICAORACA, R.ESPECIES
      FROM MOVIMENTO_LOTE ML
      LEFT JOIN LOTES L    ON L.ID = ML.IDLOTE
      LEFT JOIN CLIENTES C ON C.ID = ML.CODVEN
      LEFT JOIN RACAS R    ON R.ID = L.RACAXX
      LEFT JOIN CONDICAOPAGTOS CP ON CP.ID = L.CONDIC
      WHERE ML.IDMOV = @idMov
    `);
  if (!r.recordset.length) return null;
  const row = r.recordset[0];

  // Quanto essa venda pode ter em QTDXXX sem estourar o total do lote —
  // soma tudo que já foi vendido do mesmo lote (outras vendas) e subtrai
  // do total cadastrado; a própria quantidade desta venda não conta como
  // "consumida" pra esse cálculo, senão o teto encolheria a cada edição.
  let qtdRestante: number | undefined;
  if (row.QTDANIMAIS != null && row.IDLOTE != null) {
    const rSoma = await pool.request()
      .input('idLote', sql.Int, row.IDLOTE)
      .input('idMov', sql.Int, idMov)
      .query(`
        SELECT SUM(ISNULL(QTDXXX, 0)) AS QTD_OUTRAS
        FROM MOVIMENTO_LOTE WHERE IDLOTE = @idLote AND IDMOV <> @idMov
      `);
    const vendidoPorOutras = rSoma.recordset[0]?.QTD_OUTRAS || 0;
    qtdRestante = row.QTDANIMAIS - vendidoPorOutras;
  }

  return {
    id:            row.ID,
    idMov:         row.IDMOV,
    idLote:        row.IDLOTE,
    lotexx:        row.LOTEXX ?? row.LOTEXX_ML ?? '',
    deslot:        row.DESLOT,
    rpxxx:         row.RPXXX,
    sbbxxx:        row.SBBXXX,
    pesoxx:        row.PESOXX,
    pelagem:       row.PELAGE,
    datnas:        row.DATNAS,
    codven:        row.CODVEN ?? row.CODVEN_ML,
    nomeVendedor:  row.NOME_VENDEDOR,
    descricaoRaca: row.DESCRICAORACA,
    especies:      row.ESPECIES,
    qtdxxx:        row.QTDXXX,
    vlrpar:        row.VLRPAR,
    vlrtot:        row.VLRTOT,
    vlrdes:        row.VLRDES,
    qtdpar:        row.QTDPAR,
    comiss:        row.COMISS,
    comissVendedor: row.COMISS_VENDEDOR,
    // Comissão/condição próprias do lote — mesmos campos de lotesDisponiveis.
    // Sem eles, ao editar a venda o recálculo caía no % e nas parcelas do
    // leilão e ignorava a comissão cadastrada no lote (ex.: Venda Particular).
    condic:        row.CONDIC,
    condicaoQtdpar: row.CONDICAO_QTDPAR,
    comcom:        row.COMCOM,
    comven:        row.COMVEN,
    datlan:        row.DATLAN,
    qtdAnimais:    row.QTDANIMAIS,
    qtdRestante,
  };
}

// ─── parcelas por IDMOVLOTE ──────────────────────────────────────────────────

/**
 * Parcelas (MOVIMENTO_PARCELAMENTO) dos IDMOVLOTE informados, agrupadas pela
 * chave composta `${IDMOVLOTE}_${IDCLI}` (lote rateado entre compradores
 * compartilha o IDMOVLOTE — chamados #61/#62).
 *
 * A lista vai num parâmetro só (STRING_SPLIT) com HASH JOIN forçado: com
 * `IN (@ml0..@mlN)` o otimizador fazia nested loops e varria a tabela inteira
 * (sem índice em IDMOVLOTE, 131 mil linhas na Macedo) uma vez por ID — a
 * consulta por comprador, com ~600 vendas, estourava o timeout de 60s. Com o
 * hash join é uma varredura só (~1s), com ou sem índice.
 */
export async function buscarParcelasPorMovLote(idMovLotes: number[]) {
  const porChave: Record<string, { ordxxx: any; datven: string; vlrpar: number; pripar: string }[]> = {};
  if (!idMovLotes.length) return porChave;
  const pool = await getPool();
  const r = await pool.request()
    .input('ids', sql.VarChar(sql.MAX), idMovLotes.join(','))
    .query(`
      SELECT IDMOVLOTE, IDCLI, ORDXXX, FORMAT(DATVEN,'dd/MM/yyyy') AS DATVEN_F, VLRPAR, PRIPAR
      FROM MOVIMENTO_PARCELAMENTO
      WHERE IDMOVLOTE IN (SELECT TRY_CAST(value AS INT) FROM STRING_SPLIT(@ids, ','))
      ORDER BY IDMOVLOTE, DATVEN, ORDXXX
      OPTION (HASH JOIN)
    `);
  for (const p of r.recordset) {
    const key = `${p.IDMOVLOTE}_${p.IDCLI}`;
    (porChave[key] ||= []).push({ ordxxx: p.ORDXXX, datven: p.DATVEN_F, vlrpar: p.VLRPAR, pripar: p.PRIPAR });
  }
  return porChave;
}

// ─── compradores ─────────────────────────────────────────────────────────────

// Por banco: com uma marcação só para todos, a coluna era criada no primeiro banco
// que usasse a tela (ex.: Macedo) e os outros (LoteRural/AgendaRemates) ficavam sem
// ela — e todo "Adicionar comprador" falhava no INSERT com ID_PISTEIRO.
const colunaPisteiroPorBanco = new Set<string>();
export async function garantirColunaMovCompPisteiro() {
  const banco = getBanco();
  if (colunaPisteiroPorBanco.has(banco)) return;
  const pool = await getPool();
  await pool.request().query(`
    IF NOT EXISTS (
      SELECT * FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME='MOVIMENTO_COMPRADOR' AND COLUMN_NAME='ID_PISTEIRO'
    )
    ALTER TABLE MOVIMENTO_COMPRADOR ADD ID_PISTEIRO INT NULL
  `);
  // Crédito do comprador (dez/2026): mesma ideia da Fidelidade, em R$. Coluna nova,
  // criada sob demanda como a do pisteiro; o Delphi não a lê.
  await pool.request().query(`
    IF NOT EXISTS (
      SELECT * FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME='MOVIMENTO_COMPRADOR' AND COLUMN_NAME='VALOR_CREDITO'
    )
    ALTER TABLE MOVIMENTO_COMPRADOR ADD VALOR_CREDITO DECIMAL(18,2) NULL
  `);
  colunaPisteiroPorBanco.add(banco);
}

export async function listarCompradores(idMov: number) {
  await garantirColunaMovCompPisteiro();
  const pool = await getPool();
  const r = await pool.request()
    .input('idMov', sql.Int, idMov)
    .query(`
      SELECT MC.*, C.NOMEXX, C.CPFXXX, C.CNPJXX, CP.DESFIN,
             CP_PROP.NOME_PROPRIEDADE, CP_PROP.CIDADE, CP_PROP.ESTADO,
             PIST.NOMEXX AS NOME_PISTEIRO
      FROM MOVIMENTO_COMPRADOR MC
      LEFT JOIN CLIENTES C ON C.ID = MC.IDCLI
      LEFT JOIN CONDICAOPAGTOS CP ON CP.ID = MC.IDCONDPAGTO
      LEFT JOIN CLIENTES_PROPRIEDADES CP_PROP ON CP_PROP.ID = MC.ID_PROPRIEDADE
      LEFT JOIN CLIENTES PIST ON PIST.ID = MC.ID_PISTEIRO
      WHERE MC.IDMOV = @idMov
      ORDER BY MC.ID
    `);
  return r.recordset.map((row: any) => ({
    id:                row.ID,
    idMov:             row.IDMOV,
    idMovLote:         row.IDMOVLOTE,
    idCli:             Number(row.IDCLI),
    nomexx:            row.NOMEXX,
    cpfxxx:            row.CPFXXX,
    cnpjxx:            row.CNPJXX,
    idCondPagto:       row.IDCONDPAGTO,
    desfin:            row.DESFIN,
    percen:            row.PERCEN,
    valorOriginal:     row.VALORORIGINAL,
    valorPagar:        row.VALORPAGAR,
    valorDesconto:     row.VALORDESCONTO,
    valorComissao:     row.VALORCOMISSAO,
    comissao:          row.COMISSAO,
    valorBaseComissao: row.VALORBASECOMISSAO,
    valorComissaoVendedor: row.VALORCOMISSAOVENDEDOR,
    comissaoVendedor:  row.COMISSAOVENDEDOR,
    valorBaseComissaoVendedor: row.VALORBASECOMISSAOVENDEDOR,
    formaPagamento:    row.FORMA_PAGAMENTO,
    idPropriedade:     row.ID_PROPRIEDADE,
    nomePropriedade:   row.NOME_PROPRIEDADE,
    cidadePropriedade: row.CIDADE,
    estadoPropriedade: row.ESTADO,
    idPisteiro:        row.ID_PISTEIRO ? Number(row.ID_PISTEIRO) : null,
    nomePisteiro:      row.NOME_PISTEIRO ?? null,
    tipoDescontoFidelidade:  row.TIPO_DESCONTO_FIDELIDADE ?? null,
    descontoFidelidade:      row.DESCONTO_FIDELIDADE,
    valorDescontoFidelidade: row.VALOR_DESCONTO_FIDELIDADE,
    valorCredito:            Number(row.VALOR_CREDITO) || 0,
  }));
}

type MovLoteBase = { vlrtot: number; vlrdes: number; comiss: number; comissVendedor: number; lotexx: string; datlan: string; qtdxxx: number };

function calcularValoresComprador(
  movLote: MovLoteBase,
  percenPct: number,
  fidelidade?: { tipo: 'P' | 'V' | null; valor: number },
  credito = 0,
) {
  const percen = percenPct / 100;
  const valorOriginal = (movLote.vlrtot + movLote.vlrdes) * percen;
  const valorDesconto = movLote.vlrdes * percen;
  let valorPagar = movLote.vlrtot * percen;

  // Desconto de fidelidade — aditivo/separado do desconto de lote (VALORDESCONTO).
  // Valor provisório: neste estágio o desconto de condição de pagamento ainda não
  // foi aplicado (isso só acontece em gerarParcelas), o mesmo comportamento que
  // VALORDESCONTO/VALORPAGAR já têm hoje antes das parcelas serem geradas.
  const tipoFid = fidelidade?.tipo ?? null;
  const brutoFid = fidelidade?.valor ?? 0;
  let valorDescontoFidelidade = 0;
  if (tipoFid === 'P' && brutoFid > 0) {
    valorDescontoFidelidade = valorPagar * (brutoFid / 100);
  } else if (tipoFid === 'V' && brutoFid > 0) {
    valorDescontoFidelidade = brutoFid;
  }
  valorDescontoFidelidade = Math.min(valorDescontoFidelidade, valorPagar);
  valorPagar -= valorDescontoFidelidade;

  // Crédito do comprador (R$): abatido depois da Fidelidade, nunca deixa o valor negativo
  const valorCredito = Math.min(Math.max(credito || 0, 0), valorPagar);
  valorPagar -= valorCredito;

  const valorBaseComissao         = movLote.vlrtot * percen;
  const valorBaseComissaoVendedor = movLote.vlrtot * percen;
  const valorComissao         = movLote.comiss * percen;
  const valorComissaoVendedor = movLote.comissVendedor * percen;
  const comissao         = valorBaseComissao > 0
    ? (valorComissao / valorBaseComissao) * 100 : 0;
  const comissaoVendedor = valorBaseComissaoVendedor > 0
    ? (valorComissaoVendedor / valorBaseComissaoVendedor) * 100 : 0;

  return {
    valorOriginal, valorDesconto, valorPagar,
    valorBaseComissao, valorBaseComissaoVendedor,
    valorComissao, valorComissaoVendedor,
    comissao, comissaoVendedor,
    tipoDescontoFidelidade: tipoFid,
    descontoFidelidade: brutoFid,
    valorDescontoFidelidade,
    valorCredito,
  };
}

// Comissão (comprador e vendedor) vira despesa de verdade em DESPESAS — só
// assim existe lançamento editável com recibo pra ela, em vez de ficar só
// guardada em MOVIMENTO_COMPRADOR sem aparecer em lugar nenhum. Chamada a
// cada vez que o comprador é salvo/editado (não em gerarParcelas): vendas
// "Acerto Direto" nunca têm parcela gerada — a comissão da casa continua
// devida mesmo assim, então não pode depender de "Gerar Parcelamento".
// Sempre apaga e recria (idempotente), usando IDLEILAO fresco de MOVIMENTO
// a cada chamada — se a venda for movida de leilão depois, a despesa se
// autocorrige na próxima vez que o comprador for salvo.
export async function sincronizarDespesasComissao(idComp: number): Promise<void> {
  const pool = await getPool();
  const rComp = await pool.request()
    .input('idComp', sql.Int, idComp)
    .query(`
      SELECT MC.ID, MC.IDCLI, MC.VALORCOMISSAO, MC.COMISSAO, MC.VALORCOMISSAOVENDEDOR, MC.COMISSAOVENDEDOR,
             M.IDLEILAO, ML.CODVEN, ML.LOTEXX
      FROM MOVIMENTO_COMPRADOR MC
      LEFT JOIN MOVIMENTO M       ON M.ID  = MC.IDMOV
      LEFT JOIN MOVIMENTO_LOTE ML ON ML.ID = MC.IDMOVLOTE
      WHERE MC.ID = @idComp
    `);
  const compRow = rComp.recordset[0];
  if (!compRow) return;

  await pool.request().input('id', sql.Int, compRow.ID)
    .query(`DELETE FROM DESPESAS WHERE IDMOVCOMPRADOR=@id`);

  const fmtPct = (v: number) => (Number(v) || 0).toFixed(2).replace(/\.?0+$/, '');
  const inserirDespesaComissao = async (
    codigoCliente: number | null, tipo: 'COMISSAO_COMPRADOR' | 'COMISSAO_VENDEDOR', valor: number, pct: number,
  ) => {
    if (!(valor > 0.01) || !codigoCliente) return;
    await pool.request()
      .input('codLei',         sql.Int,     compRow.IDLEILAO)
      .input('codigoCliente',  sql.Int,     codigoCliente)
      .input('valor',          sql.Float,   valor)
      .input('observacoes',    sql.VarChar,
        `COMISSÃO ${tipo === 'COMISSAO_VENDEDOR' ? 'VENDEDOR' : 'COMPRADOR'} ${fmtPct(pct)}% - ${compRow.LOTEXX || ''}`)
      .input('idMovComprador', sql.Int,     compRow.ID)
      .input('tipoOrigem',     sql.VarChar, tipo)
      .input('dataInclusao',   sql.Date,    new Date())
      .input('dataAlteracao',  sql.Date,    new Date())
      .query(`
        INSERT INTO DESPESAS
          (CODLEI, CODIGO_CLIENTE, D_C, VALOR, OBSERVACOES, IDMOVCOMPRADOR, TIPO_ORIGEM, DATA_INCLUSAO, DATA_ALTERACAO)
        VALUES
          (@codLei, @codigoCliente, 'D', @valor, @observacoes, @idMovComprador, @tipoOrigem, @dataInclusao, @dataAlteracao)
      `);
  };

  await inserirDespesaComissao(compRow.IDCLI,  'COMISSAO_COMPRADOR', compRow.VALORCOMISSAO || 0,         compRow.COMISSAO);
  await inserirDespesaComissao(compRow.CODVEN, 'COMISSAO_VENDEDOR',  compRow.VALORCOMISSAOVENDEDOR || 0, compRow.COMISSAOVENDEDOR);
}

export async function salvarComprador(
  idMov: number,
  idMovLote: number,
  movLote: MovLoteBase,
  d: DadosComprador,
  leilao: { id: number; comcom: number; comven: number; condic: number; codnot: string },
): Promise<number> {
  const pool = await getPool();

  const {
    valorOriginal, valorDesconto, valorPagar,
    valorBaseComissao, valorBaseComissaoVendedor,
    valorComissao, valorComissaoVendedor,
    comissao, comissaoVendedor,
    valorDescontoFidelidade,
  } = calcularValoresComprador(movLote, d.percen, {
    tipo: d.tipoDescontoFidelidade ?? null,
    valor: d.descontoFidelidade ?? 0,
  }, d.valorCredito ?? 0);

  await garantirColunaMovCompPisteiro();
  const r = await pool.request()
    .input('idMov',                       sql.Int,     idMov)
    .input('idMovLote',                   sql.Int,     idMovLote)
    .input('idLeilao',                    sql.Int,     leilao.id)
    .input('codnot',                      sql.VarChar, leilao.codnot)
    .input('idCli',                       sql.Int,     d.idCli)
    .input('idCondPagto',                 sql.Int,     d.idCondPagto)
    .input('percen',                      sql.Decimal(9, 4), d.percen)
    .input('valorOriginal',               sql.Decimal(18, 2), valorOriginal)
    .input('valorPagar',                  sql.Decimal(18, 2), valorPagar)
    .input('valorDesconto',               sql.Decimal(18, 2), valorDesconto)
    .input('valorComissao',               sql.Decimal(18, 2), valorComissao)
    .input('comissao',                    sql.Decimal(9, 4), comissao)
    .input('valorComissaoVendedor',       sql.Decimal(18, 2), valorComissaoVendedor)
    .input('comissaoVendedor',            sql.Decimal(9, 4), comissaoVendedor)
    .input('valorBaseComissao',           sql.Decimal(18, 2), valorBaseComissao)
    .input('valorBaseComissaoVendedor',   sql.Decimal(18, 2), valorBaseComissaoVendedor)
    .input('formaPagamento',              sql.VarChar, d.formaPagamento)
    .input('idPropriedade',               sql.Int,     d.idPropriedade || null)
    .input('idPisteiro',                  sql.Int,     d.idPisteiro || null)
    .input('tipoDescontoFidelidade',      sql.Char(1), d.tipoDescontoFidelidade ?? null)
    .input('descontoFidelidade',          sql.Decimal(18, 2), d.descontoFidelidade ?? 0)
    .input('valorDescontoFidelidade',     sql.Decimal(18, 2), valorDescontoFidelidade)
    .input('valorCredito',                sql.Decimal(18, 2), d.valorCredito || 0)
    .query(`
      INSERT INTO MOVIMENTO_COMPRADOR
        (IDMOV,IDMOVLOTE,IDLEILAO,CODNOT,IDCLI,IDCONDPAGTO,PERCEN,
         VALORORIGINAL,VALORPAGAR,VALORDESCONTO,VALORCOMISSAO,COMISSAO,
         VALORCOMISSAOVENDEDOR,COMISSAOVENDEDOR,
         VALORBASECOMISSAO,VALORBASECOMISSAOVENDEDOR,
         FORMA_PAGAMENTO,ID_PROPRIEDADE,ID_PISTEIRO,
         TIPO_DESCONTO_FIDELIDADE,DESCONTO_FIDELIDADE,VALOR_DESCONTO_FIDELIDADE,VALOR_CREDITO)
      OUTPUT INSERTED.ID
      VALUES
        (@idMov,@idMovLote,@idLeilao,@codnot,@idCli,@idCondPagto,@percen,
         @valorOriginal,@valorPagar,@valorDesconto,@valorComissao,@comissao,
         @valorComissaoVendedor,@comissaoVendedor,
         @valorBaseComissao,@valorBaseComissaoVendedor,
         @formaPagamento,@idPropriedade,@idPisteiro,
         @tipoDescontoFidelidade,@descontoFidelidade,@valorDescontoFidelidade,@valorCredito)
    `);

  const idComp = r.recordset[0].ID;
  await sincronizarDespesasComissao(idComp);
  return idComp;
}

export async function atualizarComprador(
  idComp: number,
  movLote: MovLoteBase,
  d: DadosComprador,
): Promise<void> {
  const pool = await getPool();

  const {
    valorOriginal, valorDesconto, valorPagar,
    valorBaseComissao, valorBaseComissaoVendedor,
    valorComissao, valorComissaoVendedor,
    comissao, comissaoVendedor,
    valorDescontoFidelidade,
  } = calcularValoresComprador(movLote, d.percen, {
    tipo: d.tipoDescontoFidelidade ?? null,
    valor: d.descontoFidelidade ?? 0,
  }, d.valorCredito ?? 0);

  await garantirColunaMovCompPisteiro();
  await pool.request()
    .input('id',                          sql.Int,     idComp)
    .input('idCondPagto',                 sql.Int,     d.idCondPagto)
    .input('percen',                      sql.Decimal(9, 4), d.percen)
    .input('valorOriginal',               sql.Decimal(18, 2), valorOriginal)
    .input('valorPagar',                  sql.Decimal(18, 2), valorPagar)
    .input('valorDesconto',               sql.Decimal(18, 2), valorDesconto)
    .input('valorComissao',               sql.Decimal(18, 2), valorComissao)
    .input('comissao',                    sql.Decimal(9, 4), comissao)
    .input('valorComissaoVendedor',       sql.Decimal(18, 2), valorComissaoVendedor)
    .input('comissaoVendedor',            sql.Decimal(9, 4), comissaoVendedor)
    .input('valorBaseComissao',           sql.Decimal(18, 2), valorBaseComissao)
    .input('valorBaseComissaoVendedor',   sql.Decimal(18, 2), valorBaseComissaoVendedor)
    .input('formaPagamento',              sql.VarChar, d.formaPagamento)
    .input('idPropriedade',               sql.Int,     d.idPropriedade || null)
    .input('idPisteiro',                  sql.Int,     d.idPisteiro || null)
    .input('tipoDescontoFidelidade',      sql.Char(1), d.tipoDescontoFidelidade ?? null)
    .input('descontoFidelidade',          sql.Decimal(18, 2), d.descontoFidelidade ?? 0)
    .input('valorDescontoFidelidade',     sql.Decimal(18, 2), valorDescontoFidelidade)
    .input('valorCredito',                sql.Decimal(18, 2), d.valorCredito || 0)
    .query(`
      UPDATE MOVIMENTO_COMPRADOR SET
        IDCONDPAGTO=@idCondPagto, PERCEN=@percen,
        VALORORIGINAL=@valorOriginal, VALORPAGAR=@valorPagar, VALORDESCONTO=@valorDesconto,
        VALORCOMISSAO=@valorComissao, COMISSAO=@comissao,
        VALORCOMISSAOVENDEDOR=@valorComissaoVendedor, COMISSAOVENDEDOR=@comissaoVendedor,
        VALORBASECOMISSAO=@valorBaseComissao, VALORBASECOMISSAOVENDEDOR=@valorBaseComissaoVendedor,
        FORMA_PAGAMENTO=@formaPagamento, ID_PROPRIEDADE=@idPropriedade, ID_PISTEIRO=@idPisteiro,
        TIPO_DESCONTO_FIDELIDADE=@tipoDescontoFidelidade, DESCONTO_FIDELIDADE=@descontoFidelidade,
        VALOR_DESCONTO_FIDELIDADE=@valorDescontoFidelidade, VALOR_CREDITO=@valorCredito
      WHERE ID=@id
    `);

  await sincronizarDespesasComissao(idComp);
}

export async function atualizarComissaoManual(
  idComp: number, valorComissao: number, valorComissaoVendedor: number,
): Promise<void> {
  const pool = await getPool();
  await pool.request()
    .input('id',                    sql.Int,     idComp)
    .input('valorComissao',         sql.Decimal(18, 2), valorComissao)
    .input('valorComissaoVendedor', sql.Decimal(18, 2), valorComissaoVendedor)
    .query(`
      UPDATE MOVIMENTO_COMPRADOR
      SET VALORCOMISSAO=@valorComissao,
          COMISSAO = CASE WHEN VALORBASECOMISSAO > 0 THEN (@valorComissao / VALORBASECOMISSAO) * 100 ELSE 0 END,
          VALORCOMISSAOVENDEDOR=@valorComissaoVendedor,
          COMISSAOVENDEDOR = CASE WHEN VALORBASECOMISSAOVENDEDOR > 0 THEN (@valorComissaoVendedor / VALORBASECOMISSAOVENDEDOR) * 100 ELSE 0 END
      WHERE ID=@id
    `);

  await sincronizarDespesasComissao(idComp);
}

export async function excluirComprador(idMov: number, idComp: number): Promise<void> {
  const pool = await getPool();
  const comp = await pool.request()
    .input('id', sql.Int, idComp)
    .query(`SELECT IDCLI, IDMOVLOTE FROM MOVIMENTO_COMPRADOR WHERE ID=@id`);
  if (!comp.recordset.length) return;
  const { IDCLI, IDMOVLOTE } = comp.recordset[0];
  await exigirSemBaixasDeCobranca({ idMov, idCli: IDCLI, idMovLote: IDMOVLOTE });

  await pool.request()
    .input('idMov',     sql.Int, idMov)
    .input('idCli',     sql.Int, IDCLI)
    .input('idMovLote', sql.Int, IDMOVLOTE)
    .query(`DELETE FROM MOVIMENTO_PARCELAMENTO WHERE IDMOV=@idMov AND IDCLI=@idCli AND IDMOVLOTE=@idMovLote`);
  await pool.request()
    .input('id', sql.Int, idComp)
    .query(`DELETE FROM DESPESAS WHERE IDMOVCOMPRADOR=@id`);
  await pool.request()
    .input('id', sql.Int, idComp)
    .query(`DELETE FROM MOVIMENTO_COMPRADOR WHERE ID=@id`);
}

// ─── parcelas ────────────────────────────────────────────────────────────────

export async function listarParcelas(idMov: number, idCli?: number) {
  const pool = await getPool();
  const req  = pool.request().input('idMov', sql.Int, idMov);
  let where = 'WHERE MP.IDMOV=@idMov';
  if (idCli) {
    req.input('idCli', sql.Int, idCli);
    where += ' AND MP.IDCLI=@idCli';
  }
  // daLeiloeira: mesma regra da conciliação (grupos iniciais da condição, ou o "Pago para")
  await garantirColunasPagamentoParcelas();
  const comGrupos = await existeTabela('CONC_CONDICAO_GRUPOS');
  const r = await req.query(`
    SELECT MP.*, C.NOMEXX, ${SQL_COLUNAS_GRUPOS(comGrupos, true)}
    FROM MOVIMENTO_PARCELAMENTO MP
    LEFT JOIN CLIENTES C ON C.ID = MP.IDCLI
    LEFT JOIN MOVIMENTO_COMPRADOR MC ON MC.IDMOVLOTE = MP.IDMOVLOTE AND MC.IDCLI = MP.IDCLI
    LEFT JOIN CONDICAOPAGTOS CP   ON CP.ID = MC.IDCONDPAGTO
    ${comGrupos ? 'LEFT JOIN CONC_CONDICAO_GRUPOS G ON G.ID_CONDPAGTO = MC.IDCONDPAGTO' : ''}
    ${where}
    ORDER BY MP.DATVEN, MP.ORDXXX
  `);
  return r.recordset.map((row: any) => ({
    daLeiloeira: ehParcelaDaLeiloeira(row),
    id:     row.ID,
    idMov:  row.IDMOV,
    idCli:  row.IDCLI,
    nomexx: row.NOMEXX,
    lotexx: row.LOTEXX,
    datlan: row.DATLAN,
    datven: row.DATVEN,
    vlrpar: row.VLRPAR,
    ordxxx: row.ORDXXX,
    pripar: row.PRIPAR,
  }));
}

/**
 * Gera (ou gera de novo) as parcelas do comprador. Quando alguma parcela já tem baixa
 * (Cobrança ou extrato), histórico ou fechamento ligado, os registros passam para as
 * parcelas novas de mesmo número — a regeneração troca os IDs.
 */
export async function gerarParcelas(p: GerarParcelasParams): Promise<void> {
  const foto = await fotografarParcelas(p.pMovimento, p.pCliente, p.pIdMovLote);
  await gerarParcelasSemProtecao(p);
  await remapearParcelas(foto);
}

async function gerarParcelasSemProtecao(p: GerarParcelasParams): Promise<void> {
  const pool = await getPool();

  // 1. DATA_SALDO do leilão
  const lRes = await pool.request()
    .input('id', sql.Int, p.pLeilao)
    .query(`SELECT DATA_SALDO, DATLEI FROM LEILOES WHERE ID=@id`);
  const dataSaldoSafra: Date | null = lRes.recordset[0]?.DATA_SALDO
    ? new Date(lRes.recordset[0].DATA_SALDO) : null;
  const dataLeilao = p.pDataLeilao
    ? new Date(p.pDataLeilao)
    : (lRes.recordset[0]?.DATLEI ? new Date(lRes.recordset[0].DATLEI) : new Date());

  // 2. Condição de pagamento: sempre a escolhida pelo comprador (MOVIMENTO_COMPRADOR),
  // é ela que define como o cliente vai efetivamente pagar (ex.: à vista com desconto).
  // A CONDIC do lote/leilão é usada só como multiplicador de QTDPAR pra precificar o
  // lote (VLRTOT = VLRPAR * QTDPAR, já resolvido no frontend ao selecionar o lote) —
  // não deve ser usada aqui pra decidir o parcelamento do contrato.
  const condId = p.pCondicaoPagto;

  const cRes = await pool.request()
    .input('id', sql.Int, condId)
    .query(`SELECT * FROM CONDICAOPAGTOS WHERE ID=@id`);
  if (!cRes.recordset.length) throw new Error('Condição de pagamento não encontrada');
  const cond = cRes.recordset[0];

  const qtdpar  = parseInt(cond.QTDPAR) || 1;
  const salpar  = parseInt(cond.SALPAR) || 0;
  const avista  = cond.AVISTA === 'S';
  const invert  = cond.INVERT === 'S';
  const safrax  = cond.SAFRAX === 'S';
  // DESCON é VARCHAR gravado no formato brasileiro ("22,50") — parseFloat direto
  // cortaria na vírgula e aplicaria 22% em vez de 22,5%.
  const descon  = parseFloat(String(cond.DESCON ?? '').replace(',', '.')) || 0;
  const entrad  = cond.ENTRAD === 'S';

  // Quantas parcelas de fato têm valor (PARC01..15) — usado abaixo pra detectar
  // condição de pagamento único (ex.: "À VISTA X% DESC"), independente do que
  // QTDPAR diga (no cadastro há valor inconsistente nesse campo entre tenants).
  let qtdParcelasComValor = 0;
  for (let i = 1; i <= 15; i++) {
    const k = i <= 9 ? `PARC0${i}` : `PARC${i}`;
    if ((parseInt(cond[k]) || 0) > 0) qtdParcelasComValor++;
  }
  const pagamentoUnico = qtdParcelasComValor === 1;

  // 3. Excluir parcelas existentes
  await pool.request()
    .input('idMov',     sql.Int, p.pMovimento)
    .input('idCli',     sql.Int, p.pCliente)
    .input('idMovLote', sql.Int, p.pIdMovLote)
    .query(`DELETE FROM MOVIMENTO_PARCELAMENTO WHERE IDMOV=@idMov AND IDCLI=@idCli AND IDMOVLOTE=@idMovLote`);

  // 4. Totpar
  let totpar = 0;
  for (let i = 1; i <= 15; i++) {
    const k = i <= 9 ? `PARC0${i}` : `PARC${i}`;
    totpar += parseFloat(cond[k]) || 0;
  }

  // 5. Desconto do lote (manual, campo "Desconto (R$)" da venda) + Desconto da condição
  // de pagamento (%) + Fidelidade — os dois últimos são aditivos sobre o mesmo valor
  // bruto (pós-desconto do lote), não compostos em sequência: fidelidade é um benefício
  // do cliente, independente de como ele decidiu pagar, então não pode "encolher" só
  // porque a condição de pagamento escolhida (ex.: à vista) já dá desconto — 3% de
  // fidelidade sobre R$15.000 tem que dar R$450, não 3% sobre os R$13.500 já com os
  // 10% de desconto à vista aplicados.
  // pValorPagar sempre recomeça do bruto (pValorOriginal) — gerarParcelas pode
  // rodar mais de uma vez pro mesmo comprador (reemitir parcelamento), e usar o
  // p.pValorPagar recebido (que já pode ter os descontos aplicados uma vez pelo
  // cálculo provisório de salvarComprador/atualizarComprador) duplicaria o desconto.
  const { pValorOriginal } = p;
  const valorDescontoLote = p.pValorDesconto || 0;
  const valorBaseDescontos = pValorOriginal - valorDescontoLote;

  let valorDescontoCondicao = 0;
  if (descon > 0) {
    valorDescontoCondicao = valorBaseDescontos * (descon / 100);
  }

  let valorDescontoFidelidade = 0;
  if (p.pTipoDescontoFidelidade === 'P' && (p.pDescontoFidelidade || 0) > 0) {
    valorDescontoFidelidade = valorBaseDescontos * ((p.pDescontoFidelidade as number) / 100);
  } else if (p.pTipoDescontoFidelidade === 'V' && (p.pDescontoFidelidade || 0) > 0) {
    valorDescontoFidelidade = p.pDescontoFidelidade as number;
  }
  valorDescontoFidelidade = Math.min(valorDescontoFidelidade, valorBaseDescontos - valorDescontoCondicao);

  // Crédito do comprador (R$), abatido depois da Fidelidade e limitado ao que sobra
  const valorCredito = Math.min(Math.max(p.pValorCredito || 0, 0),
    valorBaseDescontos - valorDescontoCondicao - valorDescontoFidelidade);

  let pValorPagar = valorBaseDescontos - valorDescontoCondicao - valorDescontoFidelidade - valorCredito;

  {
    const valorDescontoTotal = valorDescontoLote + valorDescontoCondicao;
    await pool.request()
      .input('idMov',     sql.Int,     p.pMovimento)
      .input('idCli',     sql.Int,     p.pCliente)
      .input('idMovLote', sql.Int,     p.pIdMovLote)
      .input('desc',      sql.Decimal(18, 2), valorDescontoTotal)
      .input('fid',       sql.Decimal(18, 2), valorDescontoFidelidade)
      .input('pagar',     sql.Decimal(18, 2), pValorPagar)
      .query(`UPDATE MOVIMENTO_COMPRADOR
              SET VALORDESCONTO=@desc, VALOR_DESCONTO_FIDELIDADE=@fid, VALORPAGAR=@pagar
              WHERE IDMOV=@idMov AND IDCLI=@idCli AND IDMOVLOTE=@idMovLote`);
  }

  // Plano Safra tem dois esquemas coexistindo: condições antigas com
  // ENTRADA_SAFRA/SALDO_SAFRA preenchidos (% fixo do total, ex.: "10%+90%")
  // continuam usando essa conta — já têm vendas reais gerando parcelas
  // corretamente, mudar isso agora quebraria elas na próxima reemissão.
  // Condições sem % preenchido (esquema novo) usam a mesma conta por
  // unidade do parcelamento normal (total/QTDPAR), permitindo várias
  // parcelas antes do saldo (ex.: 2+2+SALDO com QTDPAR=30 → parcelas de
  // R$1.000 cada) — só o vencimento do SALPAR continua indo pra DATA_SALDO
  // do leilão nos dois esquemas.
  const percentualEntradaSafra = parseFloat(cond.ENTRADA_SAFRA) || 0;
  const percentualSaldoSafra   = parseFloat(cond.SALDO_SAFRA)   || 0;
  const safraPercentual = safrax && (percentualEntradaSafra > 0 || percentualSaldoSafra > 0);
  let valorEntradaSafra = 0, valorSaldoSafra = 0;
  if (safraPercentual) {
    const descontoEntradaSafra = (parseFloat(cond.DESCONTO_ENTRADA_SAFRA) || 0) / 100;
    const descontoSaldoSafra   = (parseFloat(cond.DESCONTO_SALDO_SAFRA)   || 0) / 100;
    const baseEntrada = pValorPagar * (percentualEntradaSafra / 100);
    const baseSaldo   = pValorPagar * (percentualSaldoSafra   / 100);
    valorEntradaSafra = baseEntrada - (baseEntrada * descontoEntradaSafra);
    valorSaldoSafra   = baseSaldo   - (baseSaldo   * descontoSaldoSafra);
  }

  const baseDate = new Date(p.pDataBase);
  const datlan   = new Date(p.pDataBase);

  // ── coleta parcelas em memória → 1 INSERT em batch no final ────────────
  type ParcelaRow = { ordxxx: string; datven: Date; vlrpar: number; pripar: 'S' | 'N' };
  const rows: ParcelaRow[] = [];
  const addParcela = (ordxxx: string, datven: Date, vlrpar: number, pripar: 'S' | 'N') => {
    if (vlrpar > 0.01) rows.push({ ordxxx, datven, vlrpar, pripar });
  };

  const flushParcelas = async () => {
    if (rows.length === 0) return;
    const req = pool.request();
    const vals = rows.map((row, i) => {
      req.input(`im${i}`,  sql.Int,     p.pMovimento);
      req.input(`ic${i}`,  sql.Int,     p.pCliente);
      req.input(`lx${i}`,  sql.VarChar, p.pLoteNumero);
      req.input(`dl${i}`,  sql.Date,    datlan);
      req.input(`cv${i}`,  sql.Int,     p.pClienteVendedor || null);
      req.input(`cl${i}`,  sql.Int,     p.pLeilao);
      req.input(`pp${i}`,  sql.Char,    row.pripar);
      req.input(`cd${i}`,  sql.Int,     p.pLote);
      req.input(`ml${i}`,  sql.Int,     p.pIdMovLote);
      req.input(`dv${i}`,  sql.Date,    row.datven);
      req.input(`vp${i}`,  sql.Decimal(18, 2), row.vlrpar);
      req.input(`ox${i}`,  sql.VarChar, row.ordxxx);
      return `(@im${i},@ic${i},@lx${i},@dl${i},@cv${i},@cl${i},@pp${i},@cd${i},@ml${i},@dv${i},@vp${i},@ox${i})`;
    });
    await req.query(`
      INSERT INTO MOVIMENTO_PARCELAMENTO
        (IDMOV,IDCLI,LOTEXX,DATLAN,CODVEN,CODLEI,PRIPAR,CODLOT,IDMOVLOTE,DATVEN,VLRPAR,ORDXXX)
      VALUES ${vals.join(',')}
    `);
  };

  // ── modo AVISTA ─────────────────────────────────────────────────────────
  if (avista) {
    let venc = new Date(baseDate);
    let isFirst = true;
    for (let x = 1; x <= 15; x++) {
      const k      = x <= 9 ? `PARC0${x}` : `PARC${x}`;
      const parcVal = parseInt(cond[k]) || 0;
      if (parcVal <= 0) continue;

      if (isFirst) {
        // Pagamento único (só 1 parcela de valor >0, ex.: "À VISTA X% DESC")
        // sempre vence na data-base — ENTRAD='N' no cadastro dessas condições
        // não significa "tem carência de 1 mês", só que não há entrada separada
        // do valor total (que aqui é a própria parcela única).
        venc = (entrad || pagamentoUnico) ? new Date(baseDate) : incMonth(baseDate, x);
        isFirst = false;
      } else {
        venc = incMonth(venc, 1);
      }

      const ordxxx = ord2(parcVal, qtdpar);
      const vlrpar = totpar > 0 ? (pValorPagar / totpar) * parcVal : 0;
      addParcela(ordxxx, venc, vlrpar, x === 1 ? 'S' : 'N');
    }
    // Condição à vista sem nenhuma PARCxx configurada (ex.: Macedo "30% DESCONTO À
    // VISTA": PARC01=0, SALPAR=1) — antes não gerava parcela nenhuma (venda sem
    // cobrança). É pagamento único: uma parcela de entrada na data-base.
    if (rows.length === 0) addParcela('01/1', new Date(baseDate), pValorPagar, 'S');
    await flushParcelas();

    // Atualiza VLRPAR do lote com valor da 1ª parcela (disponível em memória)
    if (rows.length > 0) {
      await pool.request()
        .input('idMov',  sql.Int,     p.pMovimento)
        .input('vlrpar', sql.Decimal(18, 2), rows[0].vlrpar)
        .query(`UPDATE MOVIMENTO_LOTE SET VLRPAR=@vlrpar WHERE IDMOV=@idMov`);
    }
    return;
  }

  // ── modo INVERT (qtd/valor livres) ──────────────────────────────────────
  if (invert && p.pInvertQtd > 0) {
    let venc = new Date(baseDate);
    for (let x = 1; x <= p.pInvertQtd; x++) {
      if (x > 1) venc = incMonth(venc, 1);
      const ordxxx = ord2(x, p.pInvertQtd);
      addParcela(ordxxx, venc, p.pInvertValor, 'S');
    }
    await flushParcelas();
    return;
  }

  // ── modo NORMAL (PARC01..15 + SALPAR) ───────────────────────────────────
  let format = 0;
  for (let x = 1; x <= 15; x++) {
    const k       = x <= 9 ? `PARC0${x}` : `PARC${x}`;
    const parcVal = parseInt(cond[k]) || 0;
    if (parcVal <= 0) continue;

    format = x * parcVal;
    const ordxxx = ord2(format, qtdpar);

    const vlrcalc = pValorPagar; // já líquido de condição de pagamento + fidelidade
    const parcela = safraPercentual ? valorEntradaSafra : (vlrcalc / qtdpar);
    const vlrpar  = parcela * parcVal;

    // Datas: primeiras 2 parcelas usam baseDate, restantes incrementam
    let datven: Date;
    if (ordxxx.startsWith('01/') || ordxxx.startsWith('02/')) {
      datven = new Date(baseDate);
    } else {
      datven = incMonth(baseDate, x - 1);
    }

    addParcela(ordxxx, datven, vlrpar, x === 1 ? 'S' : 'N');
  }

  // SALPAR — saldo restante
  if (salpar > 0 && !invert) {
    // Soma das PARC01-15 já coletadas em memória (sem round-trip ao DB)
    const soma = rows.reduce((acc, r) => acc + r.vlrpar, 0);

    const vlrcalc = pValorPagar; // já líquido de condição de pagamento + fidelidade
    const parcela = safraPercentual ? valorSaldoSafra : (vlrcalc - soma) / salpar;

    // Última data das PARC01-15 já em memória, convertida em "quantos meses
    // depois da baseDate" ela cai. As parcelas do saldo continuam contando
    // meses a partir dessa MESMA baseDate — nunca incrementando a partir da
    // parcela anterior, porque incMonth clampa pro último dia do mês de
    // destino: encadear (mês a mês, a partir do resultado anterior) faz a
    // data "travar" no dia 28 depois de atravessar um fevereiro e nunca mais
    // voltar pro dia 31 nos meses que têm 31 dias.
    const lastDate = rows.length > 0
      ? rows.reduce((max, r) => r.datven > max ? r.datven : max, rows[0].datven)
      : new Date(dataLeilao);
    const mesesBase = (lastDate.getUTCFullYear() - baseDate.getUTCFullYear()) * 12
      + (lastDate.getUTCMonth() - baseDate.getUTCMonth());

    let cont = format;
    for (let x = 1; x <= salpar; x++) {
      const venc = (safrax && dataSaldoSafra)
        ? new Date(dataSaldoSafra)
        : incMonth(baseDate, mesesBase + x);
      cont++;
      addParcela(ord2(cont, qtdpar), venc, parcela, 'N');
    }
  }

  await flushParcelas();
}

// ─── atualizar parcela (data/valor) ─────────────────────────────────────────

export async function atualizarParcela(
  id: number, datven?: string, vlrpar?: number,
): Promise<void> {
  const pool = await getPool();
  const req  = pool.request().input('id', sql.Int, id);
  const sets: string[] = [];
  if (datven  !== undefined) { req.input('datven',  sql.Date,       datven);  sets.push('DATVEN=@datven');  }
  if (vlrpar  !== undefined) { req.input('vlrpar',  sql.Decimal(18, 2), vlrpar); sets.push('VLRPAR=@vlrpar');  }
  if (!sets.length) return;
  await req.query(`UPDATE MOVIMENTO_PARCELAMENTO SET ${sets.join(',')} WHERE ID=@id`);
}

// ─── propriedades do comprador ───────────────────────────────────────────────

export { listarPropriedades } from './clientePropriedadeService';

export async function salvarPropriedadeComprador(
  idMov: number, idCli: number, idPropriedade: number,
): Promise<void> {
  const pool = await getPool();
  await pool.request()
    .input('idMov',          sql.Int, idMov)
    .input('idCli',          sql.Int, idCli)
    .input('idPropriedade',  sql.Int, idPropriedade)
    .query(`UPDATE MOVIMENTO_COMPRADOR SET ID_PROPRIEDADE=@idPropriedade
            WHERE IDMOV=@idMov AND IDCLI=@idCli`);
}

// ─── fatura de compras ──────────────────────────────────────────────────────

export async function dadosFatura(idMov: number) {
  await garantirColunaAvalistaObrigatorio();
  await garantirColunaMovCompPisteiro(); // também cria VALOR_CREDITO
  const pool = await getPool();

  const rMov = await pool.request().input('id', sql.Int, idMov).query(`
    SELECT M.ID, M.IDLEILAO, M.CODNOT, M.DATLAN, M.DEFESA,
           L.LEILAO, L.DATLEI, L.LEILOE, L.COMCOM, L.COMVEN, L.AVALISTA_OBRIGATORIO,
           CIDLEI.CIDADE AS CIDADE_LEILAO, CIDLEI.ESTADO AS ESTADO_LEILAO
    FROM MOVIMENTO M
    LEFT JOIN LEILOES L ON L.ID = M.IDLEILAO
    LEFT JOIN CIDADES CIDLEI ON CIDLEI.ID = L.CODCID
    WHERE M.ID = @id
  `);
  if (!rMov.recordset.length) return null;
  const mov = rMov.recordset[0];

  const rLote = await pool.request().input('id', sql.Int, idMov).query(`
    SELECT ML.QTDXXX, ML.VLRPAR, ML.VLRTOT, ML.VLRDES, ML.QTDPAR, ML.COMISS, ML.COMISS_VENDEDOR,
           LO.LOTEXX, LO.DESLOT, LO.RPXXX, LO.SBBXXX, LO.PESOXX, LO.DATNAS, LO.OBSLOT,
           LO.PELAGE, LO.FILIACAO, LO.CATEGO,
           R.DESCRICAO AS DESCRICAORACA, R.ESPECIES,
           VEN.NOMEXX  AS NOME_VENDEDOR,  VEN.CPFXXX  AS CPF_VENDEDOR,  VEN.CNPJXX AS CNPJ_VENDEDOR,
           VEN.ENDERE  AS ENDERE_VENDEDOR, VEN.BAIRRO AS BAIRRO_VENDEDOR,
           VEN.CEPXXX  AS CEP_VENDEDOR,   COALESCE(NULLIF(VEN.CELU_1,''), NULLIF(VEN.CELU_2,''), NULLIF(VEN.TELCOM,'')) AS CELULAR_VENDEDOR,
           VEN.TELRES  AS TELRES_VENDEDOR, VEN.EMAILX  AS EMAIL_VENDEDOR,
           CIDVEN.CIDADE AS CIDADE_VENDEDOR, CIDVEN.ESTADO AS ESTADO_VENDEDOR
    FROM MOVIMENTO_LOTE ML
    LEFT JOIN LOTES LO       ON LO.ID  = ML.IDLOTE
    LEFT JOIN RACAS R        ON R.ID   = LO.RACAXX
    LEFT JOIN CLIENTES VEN   ON VEN.ID = LO.CODVEN
    LEFT JOIN CIDADES CIDVEN ON CIDVEN.ID = VEN.CIDADE
    WHERE ML.IDMOV = @id
  `);

  const rComp = await pool.request().input('id', sql.Int, idMov).query(`
    SELECT MC.ID, MC.IDCLI, MC.IDMOVLOTE, MC.PERCEN, MC.VALORORIGINAL, MC.VALORPAGAR,
           MC.VALORDESCONTO, MC.VALORCOMISSAO, MC.COMISSAO, MC.FORMA_PAGAMENTO,
           MC.VALORCOMISSAOVENDEDOR, MC.COMISSAOVENDEDOR,
           MC.TIPO_DESCONTO_FIDELIDADE, MC.DESCONTO_FIDELIDADE, MC.VALOR_DESCONTO_FIDELIDADE, MC.VALOR_CREDITO,
           MC.IDCONDPAGTO,
           C.NOMEXX, C.CPFXXX, C.CNPJXX, C.ENDERE, C.BAIRRO, C.CEPXXX, C.EMAILX,
           -- primeiro telefone preenchido (há cliente só com Celular 2 ou comercial)
           COALESCE(NULLIF(C.CELU_1,''), NULLIF(C.CELU_2,''), NULLIF(C.TELCOM,''), NULLIF(C.TELRES,'')) AS CELU_1,
           CIDC.CIDADE  AS NOMECIDADE,    CIDC.ESTADO  AS ESTADO,
           CP.DESFIN, CP.QTDPAR AS COND_QTDPAR,
           CPR.NOME_PROPRIEDADE, CPR.CIDADE AS CIDADE_PROP, CPR.ESTADO AS ESTADO_PROP,
           CPR.INSCRICAO AS INSCRICAO_PROP, CPR.LOCALIDADE AS LOCALIDADE_PROP
    FROM MOVIMENTO_COMPRADOR MC
    LEFT JOIN CLIENTES C        ON C.ID   = MC.IDCLI
    LEFT JOIN CIDADES CIDC      ON CIDC.ID = C.CIDADE
    LEFT JOIN CONDICAOPAGTOS CP ON CP.ID   = MC.IDCONDPAGTO
    -- Venda sem propriedade escolhida: usa a propriedade cadastrada do comprador (a mais
    -- antiga), igual à Consulta de Vendas — antes a fatura saía sem propriedade/inscrição
    LEFT JOIN (SELECT ID_CLIENTE, MIN(ID) AS ID FROM CLIENTES_PROPRIEDADES GROUP BY ID_CLIENTE) CPPAD
                                ON CPPAD.ID_CLIENTE = C.ID
    LEFT JOIN CLIENTES_PROPRIEDADES CPR ON CPR.ID = ISNULL(MC.ID_PROPRIEDADE, CPPAD.ID)
    WHERE MC.IDMOV = @id
    ORDER BY MC.ID
  `);

  const rParc = await pool.request().input('id', sql.Int, idMov).query(`
    SELECT IDMOVLOTE, IDCLI, ORDXXX, FORMAT(DATVEN,'dd/MM/yyyy') AS DATVEN_F, VLRPAR, PRIPAR
    FROM MOVIMENTO_PARCELAMENTO
    WHERE IDMOV = @id
    ORDER BY IDMOVLOTE, DATVEN, ORDXXX
  `);

  // Chave composta IDMOVLOTE+IDCLI: quando o lote é rateado entre vários
  // compradores, todos compartilham o mesmo IDMOVLOTE — agrupar só por
  // IDMOVLOTE juntava as parcelas de todos os compradores (chamado #62).
  const parcelasPorMovLote: Record<string, any[]> = {};
  for (const p of rParc.recordset) {
    const key = `${p.IDMOVLOTE}_${p.IDCLI}`;
    if (!parcelasPorMovLote[key]) parcelasPorMovLote[key] = [];
    parcelasPorMovLote[key].push({
      ordxxx: p.ORDXXX,
      datven: p.DATVEN_F,
      vlrpar: p.VLRPAR,
      pripar: p.PRIPAR,
    });
  }

  const l = rLote.recordset[0] || null;

  return {
    id:       mov.ID,
    codnot:   mov.CODNOT,
    datlan:   mov.DATLAN ? new Date(mov.DATLAN).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—',
    leilao:   mov.LEILAO,
    leiloeiro: mov.LEILOE || undefined,
    datlei:   mov.DATLEI ? new Date(mov.DATLEI).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—',
    cidadeLeilao: mov.CIDADE_LEILAO,
    estadoLeilao: mov.ESTADO_LEILAO,
    avalistaObrigatorio: mov.AVALISTA_OBRIGATORIO === 'S' ? 'S' : 'N',
    lote: l ? {
      lotexx:        l.LOTEXX,
      deslot:        l.DESLOT,
      rpxxx:         l.RPXXX,
      sbbxxx:        l.SBBXXX,
      pesoxx:        l.PESOXX,
      /** true = PESOXX é o peso total do lote (Knorr); false = por cabeça */
      pesoLoteTotal: await pesoLoteEhTotal(),
      catego:        l.CATEGO,
      descricaoRaca: l.DESCRICAORACA,
      especies:      l.ESPECIES,
      qtdxxx:        l.QTDXXX,
      vlrpar:        l.VLRPAR,
      vlrtot:        l.VLRTOT,
      vlrdes:        l.VLRDES,
      comiss:        l.COMISS,
      comissVendedor: l.COMISS_VENDEDOR,
      datnas:        l.DATNAS ? new Date(l.DATNAS).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : undefined,
      obslot:        l.OBSLOT,
      pelagem:       l.PELAGE,
      nomeVendedor:  l.NOME_VENDEDOR,
      cpfVendedor:   l.CPF_VENDEDOR,
      cnpjVendedor:  l.CNPJ_VENDEDOR,
      endereVendedor:  l.ENDERE_VENDEDOR,
      bairroVendedor:  l.BAIRRO_VENDEDOR,
      cepVendedor:     l.CEP_VENDEDOR,
      celularVendedor: l.CELULAR_VENDEDOR,
      telresVendedor:  l.TELRES_VENDEDOR,
      emailVendedor:   l.EMAIL_VENDEDOR,
      cidadeVendedor:  l.CIDADE_VENDEDOR,
      estadoVendedor:  l.ESTADO_VENDEDOR,
    } : null,
    compradores: rComp.recordset.map((c: any) => ({
      id:             c.ID,
      idCli:          c.IDCLI,
      nomexx:         c.NOMEXX,
      cpfxxx:         c.CPFXXX,
      cnpjxx:         c.CNPJXX,
      endere:         c.ENDERE,
      bairro:         c.BAIRRO,
      cepxxx:         c.CEPXXX,
      celu1:          c.CELU_1,
      emailx:         c.EMAILX,
      nomeCidade:     c.NOMECIDADE,
      nomeEstado:     c.ESTADO,
      percen:         c.PERCEN,
      valorOriginal:  c.VALORORIGINAL,
      valorPagar:     c.VALORPAGAR,
      valorDesconto:  c.VALORDESCONTO,
      valorComissao:  c.VALORCOMISSAO,
      comissao:       c.COMISSAO,
      valorComissaoVendedor: c.VALORCOMISSAOVENDEDOR,
      comissaoVendedor:      c.COMISSAOVENDEDOR,
      tipoDescontoFidelidade:  c.TIPO_DESCONTO_FIDELIDADE,
      descontoFidelidade:      c.DESCONTO_FIDELIDADE,
      valorDescontoFidelidade: c.VALOR_DESCONTO_FIDELIDADE,
      valorCredito:            Number(c.VALOR_CREDITO) || 0,
      formaPagamento: c.FORMA_PAGAMENTO,
      desfin:         c.DESFIN,
      qtdparCond:     c.COND_QTDPAR != null ? Number(c.COND_QTDPAR) : null,
      nomePropriedade: c.NOME_PROPRIEDADE,
      cidadeProp:      c.CIDADE_PROP,
      estadoProp:      c.ESTADO_PROP,
      inscricaoProp:   c.INSCRICAO_PROP,
      localidadeProp:  c.LOCALIDADE_PROP,
      parcelas:        parcelasPorMovLote[`${c.IDMOVLOTE}_${c.IDCLI}`] || [],
    })),
  };
}

// ─── fatura unificada (N lotes agrupados por leilão + comprador+vendedor, ──
// ─── só vendedor, ou só comprador — ver `modo`) ─────────────────────────────

export type ModoFaturaUnificada = 'par' | 'vendedor' | 'comprador';

export interface FaturaUnificadaLote {
  idMc: number;
  idMov: number;
  idMovLote: number;
  codnot?: string;
  datlan: string;
  lotexx?: string;
  deslot?: string;
  rpxxx?: string;
  sbbxxx?: string;
  pesoxx?: number;
  /** Kg da parte do comprador, pela regra do banco */
  pesoKg?: number;
  /** true = PESOXX é o peso total do lote (Knorr); false = por cabeça */
  pesoLoteTotal?: boolean;
  catego?: string;
  descricaoRaca?: string;
  especies?: string;
  qtdxxx?: number;
  valorOriginal: number;
  valorPagar: number;
  valorDesconto: number;
  valorDescontoFidelidade: number;
  valorCredito: number;
  tipoDescontoFidelidade: 'P' | 'V' | null;
  descontoFidelidade: number;
  valorComissao: number;
  comissao: number;
  formaPagamento?: string;
  desfin?: string;
  qtdparCond: number;
  parcelas: Array<{ ordxxx?: string; datven?: string; vlrpar?: number; pripar?: string }>;
  // Preenchidos só quando modo !== 'par' — identifica a contraparte (comprador
  // quando modo='vendedor', vendedor quando modo='comprador') daquele lote.
  idContraparte?: number;
  nomeContraparte?: string;
  documentoContraparte?: string;
  comissaoVendedor?: number;
  valorComissaoVendedor: number;
}

export interface FaturaUnificadaParte {
  id: number;
  nomexx?: string;
  cpfxxx?: string;
  cnpjxx?: string;
  totalSinal: number;
  totalComissao: number;
}

export interface FaturaUnificadaGrupo {
  idLeilao: number;
  leilao?: string;
  leiloeiro?: string;
  cidadeLeilao?: string;
  estadoLeilao?: string;
  datlei?: string;
  modo: ModoFaturaUnificada;
  // null quando modo='comprador' (o vendedor varia por lote, ver lotes[].nomeContraparte / contrapartes)
  vendedor: {
    id: number; nomexx?: string; cpfxxx?: string; cnpjxx?: string;
    endere?: string; bairro?: string; cepxxx?: string;
    celu1?: string; telres?: string; emailx?: string;
    nomeCidade?: string; nomeEstado?: string;
  } | null;
  // null quando modo='vendedor' (o comprador varia por lote)
  comprador: {
    id: number; nomexx?: string; cpfxxx?: string; cnpjxx?: string;
    endere?: string; bairro?: string; cepxxx?: string;
    celu1?: string; celu2?: string; telcom?: string; telres?: string; emailx?: string;
    nomeCidade?: string; nomeEstado?: string; nomePropriedade?: string; inscricaoProp?: string; cidadeProp?: string; estadoProp?: string;
  } | null;
  // Lista da parte que varia (compradores quando modo='vendedor', vendedores
  // quando modo='comprador'); vazio quando modo='par'.
  contrapartes: FaturaUnificadaParte[];
  lotes: FaturaUnificadaLote[];
  totais: {
    totalCompra: number;
    totalAVista: number;
    totalPromissorias: number;
    totalSinal: number;
    totalComissao: number;
    totalDesconto: number;
    totalDescontoFidelidade: number;
    totalCredito: number;
    totalComissaoVendedor: number;
    totalLiquidoVendedor: number;
  };
}

export async function dadosFaturaUnificada(ids: number[], modo: ModoFaturaUnificada = 'par'): Promise<FaturaUnificadaGrupo[]> {
  if (!ids.length) return [];
  await garantirColunaMovCompPisteiro(); // também cria VALOR_CREDITO
  const pool = await getPool();
  const req = pool.request();
  const placeholders = ids.map((id, i) => { req.input(`id${i}`, sql.Int, id); return `@id${i}`; });

  const pesoTotal = await pesoLoteEhTotal();
  const rMc = await req.query(`
    SELECT MC.ID, MC.IDMOV, MC.IDMOVLOTE, MC.IDCLI, MC.PERCEN, MC.VALORORIGINAL, MC.VALORPAGAR,
           MC.VALORDESCONTO, MC.VALORCOMISSAO, MC.COMISSAO, MC.FORMA_PAGAMENTO, MC.IDCONDPAGTO,
           MC.VALORCOMISSAOVENDEDOR, MC.COMISSAOVENDEDOR,
           MC.TIPO_DESCONTO_FIDELIDADE, MC.DESCONTO_FIDELIDADE, MC.VALOR_DESCONTO_FIDELIDADE, MC.VALOR_CREDITO,
           M.IDLEILAO, M.CODNOT, M.DATLAN,
           LEI.LEILAO, LEI.DATLEI, LEI.LEILOE,
           CIDLEI.CIDADE AS CIDADE_LEILAO, CIDLEI.ESTADO AS ESTADO_LEILAO,
           ML.QTDXXX, ML.CODVEN AS ID_VENDEDOR,
           LO.LOTEXX, LO.DESLOT, LO.RPXXX, LO.SBBXXX, LO.PESOXX, LO.CATEGO,
           R.DESCRICAO AS DESCRICAORACA, R.ESPECIES,
           VEN.NOMEXX AS NOME_VENDEDOR, VEN.CPFXXX AS CPF_VENDEDOR, VEN.CNPJXX AS CNPJ_VENDEDOR,
           VEN.ENDERE AS ENDERE_VENDEDOR, VEN.BAIRRO AS BAIRRO_VENDEDOR, VEN.CEPXXX AS CEP_VENDEDOR,
           COALESCE(NULLIF(VEN.CELU_1,''), NULLIF(VEN.CELU_2,''), NULLIF(VEN.TELCOM,'')) AS CELULAR_VENDEDOR, VEN.TELRES AS TELRES_VENDEDOR, VEN.EMAILX AS EMAIL_VENDEDOR,
           CIDVEN.CIDADE AS CIDADE_VENDEDOR, CIDVEN.ESTADO AS ESTADO_VENDEDOR,
           C.NOMEXX, C.CPFXXX, C.CNPJXX, C.ENDERE, C.BAIRRO, C.CEPXXX,
           C.CELU_1, C.CELU_2, C.TELCOM, C.TELRES, C.EMAILX,
           CIDC.CIDADE AS NOMECIDADE, CIDC.ESTADO AS ESTADO,
           CP.DESFIN, CP.QTDPAR AS COND_QTDPAR, CP.AVISTA AS COND_AVISTA, CP.ENTRAD AS COND_ENTRAD,
           CPR.NOME_PROPRIEDADE, CPR.INSCRICAO AS INSCRICAO_PROP,
           CPR.CIDADE AS CIDADE_PROP, CPR.ESTADO AS ESTADO_PROP
    FROM MOVIMENTO_COMPRADOR MC
    LEFT JOIN MOVIMENTO M       ON M.ID  = MC.IDMOV
    LEFT JOIN LEILOES LEI       ON LEI.ID = M.IDLEILAO
    LEFT JOIN CIDADES CIDLEI    ON CIDLEI.ID = LEI.CODCID
    LEFT JOIN MOVIMENTO_LOTE ML ON ML.ID  = MC.IDMOVLOTE
    LEFT JOIN LOTES LO          ON LO.ID  = ML.IDLOTE
    LEFT JOIN RACAS R           ON R.ID   = LO.RACAXX
    LEFT JOIN CLIENTES VEN      ON VEN.ID = ML.CODVEN
    LEFT JOIN CIDADES CIDVEN    ON CIDVEN.ID = VEN.CIDADE
    LEFT JOIN CLIENTES C        ON C.ID   = MC.IDCLI
    LEFT JOIN CIDADES CIDC      ON CIDC.ID = C.CIDADE
    LEFT JOIN CONDICAOPAGTOS CP ON CP.ID   = MC.IDCONDPAGTO
    -- Venda sem propriedade escolhida: usa a propriedade cadastrada do comprador (a mais
    -- antiga), igual à Consulta de Vendas — antes a fatura saía sem propriedade/inscrição
    LEFT JOIN (SELECT ID_CLIENTE, MIN(ID) AS ID FROM CLIENTES_PROPRIEDADES GROUP BY ID_CLIENTE) CPPAD
                                ON CPPAD.ID_CLIENTE = C.ID
    LEFT JOIN CLIENTES_PROPRIEDADES CPR ON CPR.ID = ISNULL(MC.ID_PROPRIEDADE, CPPAD.ID)
    WHERE MC.ID IN (${placeholders.join(',')})
    ORDER BY M.IDLEILAO, MC.IDCLI, ML.CODVEN, TRY_CAST(LO.LOTEXX AS INT), LO.LOTEXX
  `);

  const idMovLotes = [...new Set(rMc.recordset.map((r: any) => r.IDMOVLOTE).filter((v: any) => v != null))];
  // Chave composta IDMOVLOTE+IDCLI: quando o lote é rateado entre vários
  // compradores, todos compartilham o mesmo IDMOVLOTE — agrupar só por
  // IDMOVLOTE misturava as parcelas de todos os compradores no PDF de cada
  // um (chamado #62, mesma causa do #61 na Consulta de Vendas).
  const parcelasPorMovLote: Record<string, any[]> = await buscarParcelasPorMovLote(idMovLotes as number[]);

  const grupos = new Map<string, FaturaUnificadaGrupo>();
  const contrapartesPorGrupo = new Map<string, Map<number, FaturaUnificadaParte>>();

  for (const r of rMc.recordset) {
    const idVendedor  = Number(r.ID_VENDEDOR);
    const idComprador = Number(r.IDCLI);
    const chave = modo === 'vendedor' ? `${r.IDLEILAO}_V_${idVendedor}`
                : modo === 'comprador' ? `${r.IDLEILAO}_C_${idComprador}`
                : `${r.IDLEILAO}_${idComprador}_${idVendedor}`;

    if (!grupos.has(chave)) {
      const vendedorInfo = {
        id: idVendedor, nomexx: r.NOME_VENDEDOR, cpfxxx: r.CPF_VENDEDOR, cnpjxx: r.CNPJ_VENDEDOR,
        endere: r.ENDERE_VENDEDOR, bairro: r.BAIRRO_VENDEDOR, cepxxx: r.CEP_VENDEDOR,
        celu1: r.CELULAR_VENDEDOR, telres: r.TELRES_VENDEDOR, emailx: r.EMAIL_VENDEDOR,
        nomeCidade: r.CIDADE_VENDEDOR, nomeEstado: r.ESTADO_VENDEDOR,
      };
      const compradorInfo = {
        id: idComprador, nomexx: r.NOMEXX, cpfxxx: r.CPFXXX, cnpjxx: r.CNPJXX,
        endere: r.ENDERE, bairro: r.BAIRRO, cepxxx: r.CEPXXX,
        celu1: r.CELU_1, celu2: r.CELU_2, telcom: r.TELCOM, telres: r.TELRES, emailx: r.EMAILX,
        nomeCidade: r.NOMECIDADE, nomeEstado: r.ESTADO,
        nomePropriedade: r.NOME_PROPRIEDADE,
        inscricaoProp: r.INSCRICAO_PROP,
        cidadeProp: r.CIDADE_PROP, estadoProp: r.ESTADO_PROP,
      };
      grupos.set(chave, {
        idLeilao: r.IDLEILAO,
        leilao: r.LEILAO,
        leiloeiro: r.LEILOE || undefined,
        cidadeLeilao: r.CIDADE_LEILAO || undefined,
        estadoLeilao: r.ESTADO_LEILAO || undefined,
        datlei: r.DATLEI ? new Date(r.DATLEI).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : undefined,
        modo,
        vendedor: modo === 'comprador' ? null : vendedorInfo,
        comprador: modo === 'vendedor' ? null : compradorInfo,
        contrapartes: [],
        lotes: [],
        totais: {
          totalCompra: 0, totalAVista: 0, totalPromissorias: 0, totalSinal: 0, totalComissao: 0, totalDesconto: 0,
          totalDescontoFidelidade: 0, totalCredito: 0,
          totalComissaoVendedor: 0, totalLiquidoVendedor: 0,
        },
      });
      contrapartesPorGrupo.set(chave, new Map());
    }

    const grupo = grupos.get(chave)!;
    const parcelasGravadas: any[] = parcelasPorMovLote[`${r.IDMOVLOTE}_${r.IDCLI}`] || [];
    // Sinal/1ª parcela (à vista, à vista com desconto, entrada do Plano Safra,
    // 01/24 e 02/24...) vence sempre no dia do leilão na fatura unificada: o
    // escritório às vezes digita na venda a data em que o comprador combinou
    // pagar (ex.: 04/12, 05/12) e isso espalhava o "primeiro vencimento" em
    // várias linhas no totalizador — a Knorr quer tudo junto no 1º vencimento
    // (chamado Knorr, dez/2026, fatura de vendedor do 10º Dom Amado).
    // Exceção, igual ao gerarParcelas: condição à vista sem entrada e com mais
    // de uma parcela (ex.: 30/60/90) tem a 1ª parcela 1 mês depois de propósito.
    const datleiBr = r.DATLEI ? new Date(r.DATLEI).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : null;
    const sinalVenceNoLeilao = !(r.COND_AVISTA === 'S' && r.COND_ENTRAD !== 'S' && parcelasGravadas.length > 1);
    const parcelas = (datleiBr && sinalVenceNoLeilao)
      ? parcelasGravadas.map(p => p.pripar === 'S' ? { ...p, datven: datleiBr } : p)
      : parcelasGravadas;
    const qtdparCond = r.COND_QTDPAR != null ? Number(r.COND_QTDPAR) : parcelas.length;
    const valorOriginal = r.VALORORIGINAL || 0;
    const valorPagar     = r.VALORPAGAR    || 0;
    // Condição à vista com parcela única gravada como saldo (PRIPAR='N' — vendas
    // do Delphi na "30% DESCONTO À VISTA" da Macedo) também é pagamento à vista:
    // antes caía em "Total em Promissórias". AVISTA sozinho não basta: no cadastro
    // ele também está ligado em condições parceladas ("25 PARCELAS COM 10% ..."),
    // por isso exige parcela única.
    const pagamentoUnicoAVista = r.COND_AVISTA === 'S' && parcelas.length === 1;
    const primeiraParcela = parcelas.find(p => p.pripar === 'S') ?? (pagamentoUnicoAVista ? parcelas[0] : undefined);
    // Sem parcela marcada como sinal (PRIPAR='S'), nada foi cobrado no ato da
    // venda — não pode cair em "Sinal"/"À Vista" só porque a condição tem uma
    // única parcela (ex.: "Vencimento Único" pode vencer meses depois; QTDPAR
    // baixo não significa que o valor foi pago na hora).
    const valorSinal = primeiraParcela ? (primeiraParcela.vlrpar || 0) : 0;
    const aVista = primeiraParcela != null && Math.abs(valorSinal - valorPagar) < 0.01;
    // Acerto Direto não gera nenhuma linha em MOVIMENTO_PARCELAMENTO — a casa
    // não cobra nem rastreia esse valor (comprador acerta direto com o
    // vendedor), então não vira "Promissória" também: só documenta o valor
    // em Total da Compra/Comissão, sem sugerir cobrança futura pela casa.
    const temParcelamentoGerado = parcelas.length > 0;

    let idContraparte: number | undefined;
    let nomeContraparte: string | undefined;
    let documentoContraparte: string | undefined;
    if (modo === 'vendedor') {
      idContraparte = idComprador;
      nomeContraparte = r.NOMEXX;
      documentoContraparte = r.CNPJXX || r.CPFXXX;
    } else if (modo === 'comprador') {
      idContraparte = idVendedor;
      nomeContraparte = r.NOME_VENDEDOR;
      documentoContraparte = r.CNPJ_VENDEDOR || r.CPF_VENDEDOR;
    }

    grupo.lotes.push({
      idMc: r.ID, idMov: r.IDMOV, idMovLote: r.IDMOVLOTE, codnot: r.CODNOT,
      datlan: r.DATLAN ? new Date(r.DATLAN).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—',
      lotexx: r.LOTEXX, deslot: r.DESLOT, rpxxx: r.RPXXX, sbbxxx: r.SBBXXX, pesoxx: r.PESOXX,
      pesoKg: kgDaParte(r.PESOXX, Number(r.QTDXXX || 0) * ((r.PERCEN ?? 100) / 100), r.PERCEN, pesoTotal), pesoLoteTotal: pesoTotal,
      catego: r.CATEGO, descricaoRaca: r.DESCRICAORACA, especies: r.ESPECIES, qtdxxx: r.QTDXXX,
      valorOriginal, valorPagar,
      valorDesconto: r.VALORDESCONTO || 0, valorDescontoFidelidade: r.VALOR_DESCONTO_FIDELIDADE || 0,
      valorCredito: Number(r.VALOR_CREDITO) || 0,
      tipoDescontoFidelidade: r.TIPO_DESCONTO_FIDELIDADE ?? null, descontoFidelidade: r.DESCONTO_FIDELIDADE || 0,
      valorComissao: r.VALORCOMISSAO || 0, comissao: r.COMISSAO || 0,
      formaPagamento: r.FORMA_PAGAMENTO, desfin: r.DESFIN, qtdparCond,
      parcelas,
      idContraparte, nomeContraparte, documentoContraparte,
      comissaoVendedor: r.COMISSAOVENDEDOR, valorComissaoVendedor: r.VALORCOMISSAOVENDEDOR || 0,
    });

    grupo.totais.totalCompra   += valorOriginal;
    grupo.totais.totalComissao += r.VALORCOMISSAO || 0;
    grupo.totais.totalDesconto += r.VALORDESCONTO || 0;
    grupo.totais.totalDescontoFidelidade += r.VALOR_DESCONTO_FIDELIDADE || 0;
    grupo.totais.totalCredito            += Number(r.VALOR_CREDITO) || 0;
    grupo.totais.totalSinal        += valorSinal;
    grupo.totais.totalPromissorias += temParcelamentoGerado ? (valorPagar - valorSinal) : 0;
    if (aVista) grupo.totais.totalAVista += valorPagar;
    grupo.totais.totalComissaoVendedor += r.VALORCOMISSAOVENDEDOR || 0;
    grupo.totais.totalLiquidoVendedor  += valorOriginal - (r.VALORCOMISSAOVENDEDOR || 0) - (r.VALORDESCONTO || 0) - (r.VALOR_DESCONTO_FIDELIDADE || 0) - (Number(r.VALOR_CREDITO) || 0);

    if (idContraparte != null) {
      const mapaContrapartes = contrapartesPorGrupo.get(chave)!;
      const atual = mapaContrapartes.get(idContraparte) || {
        id: idContraparte, nomexx: nomeContraparte,
        cpfxxx: modo === 'vendedor' ? r.CPFXXX : r.CPF_VENDEDOR,
        cnpjxx: modo === 'vendedor' ? r.CNPJXX : r.CNPJ_VENDEDOR,
        totalSinal: 0, totalComissao: 0,
      };
      atual.totalSinal    += valorSinal;
      atual.totalComissao += r.VALORCOMISSAO || 0;
      mapaContrapartes.set(idContraparte, atual);
    }
  }

  for (const [chave, grupo] of grupos) {
    grupo.contrapartes = Array.from(contrapartesPorGrupo.get(chave)!.values())
      .sort((a, b) => (a.nomexx || '').localeCompare(b.nomexx || ''));
  }

  return Array.from(grupos.values());
}

// ─── atualizar status (encaminhamentos) ─────────────────────────────────────

export async function atualizarStatus(
  id: number,
  campo: 'ST_COMISSAO' | 'ST_PARCELA' | 'ST_CONTRATO' | 'ST_EMBARQUE',
  valor: string,
): Promise<void> {
  const pool = await getPool();
  // os ST_* ficam em Movimento (VWVendas os expõe como M.ST_*) — MOVIMENTO_COMPRADOR não tem essas colunas
  await pool.request()
    .input('id',    sql.Int,     id)
    .input('valor', sql.VarChar, valor)
    .query(`UPDATE MOVIMENTO SET ${campo}=@valor WHERE ID=@id`);
}

// Pagamento das parcelas informado no Encaminhamento: para qual conta foi pago
// (LEILOEIRA ou VENDEDOR) e em que data — junto da FORMA_PAGAMENTO que já existia.
const colunasPagamentoPorBanco = new Set<string>();
export async function garantirColunasPagamentoParcelas() {
  const banco = getBanco();
  if (colunasPagamentoPorBanco.has(banco)) return;
  const pool = await getPool();
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='MOVIMENTO_COMPRADOR' AND COLUMN_NAME='PAGO_PARA')
      ALTER TABLE MOVIMENTO_COMPRADOR ADD PAGO_PARA VARCHAR(20) NULL;
    IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='MOVIMENTO_COMPRADOR' AND COLUMN_NAME='DATA_PAGAMENTO_PARCELAS')
      ALTER TABLE MOVIMENTO_COMPRADOR ADD DATA_PAGAMENTO_PARCELAS DATE NULL;
    IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='MOVIMENTO_COMPRADOR' AND COLUMN_NAME='DATA_PAGAMENTO_COMISSAO')
      ALTER TABLE MOVIMENTO_COMPRADOR ADD DATA_PAGAMENTO_COMISSAO DATE NULL;
    IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='MOVIMENTO_COMPRADOR' AND COLUMN_NAME='PAGO_PARA_COMISSAO')
      ALTER TABLE MOVIMENTO_COMPRADOR ADD PAGO_PARA_COMISSAO VARCHAR(20) NULL;
  `);
  colunasPagamentoPorBanco.add(banco);
}

/** Grava os campos de pagamento informados (os ausentes ficam como estão) — o comprador
 *  costuma pagar a comissão num dia e a entrada em outro, por isso datas separadas. */
export async function atualizarPagamentoParcelas(
  idMov: number,
  d: { pagoPara?: string | null; dataPagamento?: string | null; pagoParaComissao?: string | null; dataPagamentoComissao?: string | null },
): Promise<void> {
  await garantirColunasPagamentoParcelas();
  const pool = await getPool();
  const req = pool.request().input('idMov', sql.Int, idMov);
  const sets: string[] = [];
  if (d.pagoPara !== undefined)              { req.input('pagoPara', sql.VarChar, d.pagoPara);           sets.push('PAGO_PARA=@pagoPara'); }
  if (d.pagoParaComissao !== undefined)      { req.input('pagoParaCom', sql.VarChar, d.pagoParaComissao); sets.push('PAGO_PARA_COMISSAO=@pagoParaCom'); }
  if (d.dataPagamento !== undefined)         { req.input('data',     sql.Date,    d.dataPagamento);      sets.push('DATA_PAGAMENTO_PARCELAS=@data'); }
  if (d.dataPagamentoComissao !== undefined) { req.input('dataCom',  sql.Date,    d.dataPagamentoComissao); sets.push('DATA_PAGAMENTO_COMISSAO=@dataCom'); }
  if (!sets.length) return;
  await req.query(`UPDATE MOVIMENTO_COMPRADOR SET ${sets.join(', ')} WHERE IDMOV=@idMov`);
}

/** Para o Encaminhamento: parcelas com o destino (daLeiloeira) e o que a conciliação
 *  bancária já baixou de cada uma e da comissão do comprador (valor e data do extrato). */
export async function pagamentosEncaminhamento(idMov: number, idCli: number) {
  const parcelas = await listarParcelas(idMov, idCli);
  const pool = await getPool();
  if (!(await existeTabela('CONC_BAIXAS'))) {
    return { parcelas: parcelas.map(p => ({ ...p, pago: 0, dataPago: null })), comissao: { pago: 0, dataPago: null } };
  }
  const r = await pool.request()
    .input('idMov', sql.Int, idMov).input('idCli', sql.VarChar, String(idCli))
    .query(`
      SELECT B.TIPO_ALVO, B.ID_PARCELA, SUM(B.VALOR) AS PAGO, MAX(L.DATA) AS DATA_PAGO
      FROM CONC_BAIXAS B
      JOIN CONC_LANCAMENTOS L ON L.ID = B.ID_LANCAMENTO
      WHERE B.DESFEITA = 'N' AND (
        (B.TIPO_ALVO = 'PARCELA' AND B.ID_PARCELA IN (SELECT ID FROM MOVIMENTO_PARCELAMENTO WHERE IDMOV=@idMov AND IDCLI=@idCli))
        OR (B.TIPO_ALVO = 'COMISSAO_COMPRA' AND B.ID_MOV_COMPRADOR IN (SELECT ID FROM MOVIMENTO_COMPRADOR WHERE IDMOV=@idMov AND IDCLI=@idCli)))
      GROUP BY B.TIPO_ALVO, B.ID_PARCELA`);
  const porParcela = new Map<number, any>();
  let comissao = { pago: 0, dataPago: null as Date | null };
  for (const x of r.recordset) {
    if (x.TIPO_ALVO === 'PARCELA') porParcela.set(x.ID_PARCELA, x);
    else comissao = { pago: Number(x.PAGO) || 0, dataPago: x.DATA_PAGO };
  }
  return {
    parcelas: parcelas.map(p => {
      const b = porParcela.get(p.id);
      return { ...p, pago: b ? Number(b.PAGO) || 0 : 0, dataPago: b?.DATA_PAGO ?? null };
    }),
    comissao,
  };
}

export async function atualizarFormaPagamentoMovimento(idMov: number, forma: string): Promise<void> {
  const pool = await getPool();
  await pool.request()
    .input('idMov', sql.Int,     idMov)
    .input('forma', sql.VarChar, forma)
    .query(`UPDATE MOVIMENTO_COMPRADOR SET FORMA_PAGAMENTO=@forma WHERE IDMOV=@idMov`);
}

// ─── atualizar informações (sincroniza vendedor do lote) ───────────────────

export async function atualizarInfoLote(idMov: number): Promise<void> {
  const pool = await getPool();
  // só copia quando o lote existe e tem vendedor: com o lote excluído, o subselect voltava
  // NULL e apagava o vendedor da venda (e com ele a comissão do vendedor no Acerto)
  await pool.request()
    .input('idMov', sql.Int, idMov)
    .query(`
      UPDATE ML SET CODVEN = CAST(L.CODVEN AS VARCHAR(20))
      FROM MOVIMENTO_LOTE ML JOIN LOTES L ON L.ID = ML.IDLOTE
      WHERE ML.IDMOV = @idMov AND L.CODVEN IS NOT NULL
    `);
}

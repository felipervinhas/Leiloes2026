import { useState } from 'react';
import { Document, Page, Text, View, StyleSheet, PDFDownloadLink, Image } from '@react-pdf/renderer';
import { Button, Radio, Space } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import logotipoLocal from '../assets/LogotipoMacedoLeiloes.png';
import { labelRP, labelMediaUnidade } from '../utils/lote';
import { quebrarTexto } from './quebraTexto';

type Orientacao = 'retrato' | 'paisagem';

export interface VendaPDF {
  id: number;
  idLeilao?: number;
  leilao?: string;
  datlei?: string;
  lotexx?: string;
  deslot?: string;
  rpxxx?: string;
  descricaoRaca?: string;
  especies?: string;
  nomeVendedor?: string;
  nomeComprador?: string;
  qtdxxx?: number;
  /** Kg da parte do comprador, já pela regra do banco (peso total ou por cabeça) */
  pesoKg?: number;
  valorUnidade?: number;
  valorPagar?: number;
  valorComissao?: number;
  valorComissaoVendedor?: number;
  nomePisteiro?: string;
  valorDesconto?: number;
  valorDescontoFidelidade?: number;
  valorCredito?: number;
  valorLiquido?: number;
  desfin?: string;
  defesa?: string;
  parcelas?: Array<{ ordxxx?: string; datven?: string; vlrpar?: number; pripar?: string }>;
}

export interface TotaisVendas {
  totalLotes: number;
  totalValor: number;
  totalComissao: number;
  totalComissaoVendedor?: number;
  totalDesconto: number;
  totalDescontoFidelidade: number;
  totalCredito?: number;
  totalLiquido: number;
  totalQtd: number;
  mediaGeral: number;
  /** Valor ÷ peso (kg) — só dos lotes com peso cadastrado; 0 quando nenhum tem peso */
  mediaKgGeral?: number;
  /** Soma dos kg dos lotes com peso */
  pesoTotalKg?: number;
  mediasCategoria?: {
    key: string;
    categoria: string;
    qtd: number;
    valor: number;
    media: number;
    mediaKg?: number;
    pesoKg?: number;
  }[];
}

interface Props {
  vendas: VendaPDF[];
  totais: TotaisVendas;
  titulo?: string;
  empresa?: string;
  filtrosDesc?: string;
  logoBase64?: string | null;
  /** Chaves de COLUNAS_CONSULTA_VENDAS a exibir no PDF. Se omitido, mostra todas (comportamento atual). */
  colunasVisiveis?: string[];
}

/** Catálogo de colunas que o usuário pode ocultar/mostrar no PDF de Consulta de Vendas. */
// A ordem desta lista é a ordem das colunas no PDF. Começa como a Macedo pediu
// (chamado #32): Lote, Quantidade, Descrição, RP, Categoria, Valor, Comprador.
export const COLUNAS_CONSULTA_VENDAS = [
  { key: 'lote', label: 'Lote' },
  { key: 'qtd', label: 'Qtd' },
  { key: 'kg', label: 'Kg' },
  { key: 'descricao', label: 'Descrição' },
  { key: 'tatuagem', label: 'Tatuagem / RP' },
  { key: 'raca', label: 'Raça / Espécie' },
  { key: 'valorPagar', label: 'Vlr. a Pagar' },
  { key: 'comprador', label: 'Comprador' },
  { key: 'vendedor', label: 'Vendedor' },
  { key: 'pisteiro', label: 'Pisteiro' },
  { key: 'comissao', label: 'Comissão Comprador' },
  { key: 'comissaoVendedor', label: 'Comissão Vendedor' },
  { key: 'liquido', label: 'Vlr. Líquido' },
];

/** Colunas que começam desmarcadas — Pisteiro só sai no mapa se o usuário pedir. */
export const COLUNAS_CONSULTA_VENDAS_OPCIONAIS = ['pisteiro'];

const ESCURO = '#222';
const MEDIO  = '#555';
const CINZA  = '#bbb';
const CLARO  = '#f0f0f0';

const fmtR = (v?: number | null) =>
  v != null && v !== 0
    ? `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';

const fmtN = (v?: number | null) =>
  v != null && v !== 0
    ? Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
    : '—';

const fmtKg = (v?: number | null) =>
  v != null && v !== 0
    ? Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
    : '—';

const fmtData = (v?: string) => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? v : d.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
};

const s = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 7.5,
    color: '#222',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 28,
    backgroundColor: '#fff',
  },

  // Cabeçalho
  header: {
    borderBottomColor: ESCURO,
    borderBottomWidth: 2,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center' },
  headerLogo: { width: 162, height: 50, objectFit: 'contain', marginRight: 14 },
  headerTitleBox: { flexDirection: 'column', justifyContent: 'center' },
  headerTitle: { color: ESCURO, fontSize: 11, fontFamily: 'Helvetica-Bold' },
  headerSub: { color: MEDIO, fontSize: 7.5, marginTop: 2 },
  headerFiltro: { color: MEDIO, fontSize: 7, marginTop: 2, fontStyle: 'italic' },
  headerRight: { alignItems: 'flex-end' },
  headerDate: { color: MEDIO, fontSize: 7 },
  headerCount: { color: ESCURO, fontSize: 8.5, fontFamily: 'Helvetica-Bold', marginTop: 3 },

  // Linha de resumo financeiro
  resumo: {
    flexDirection: 'row',
    backgroundColor: CLARO,
    borderRadius: 4,
    borderColor: CINZA,
    borderWidth: 1,
    marginBottom: 7,
    paddingVertical: 7,
    paddingHorizontal: 10,
    justifyContent: 'space-between',
  },
  resumoItem: { flexDirection: 'column', alignItems: 'center', flex: 1 },
  resumoSep: { width: 1, backgroundColor: CINZA, marginVertical: 2 },
  resumoLabel: { fontSize: 6, color: '#888', marginBottom: 2, textAlign: 'center' as const },
  resumoValor: { fontSize: 9, fontFamily: 'Helvetica-Bold', textAlign: 'center' as const },
  mediasBox: {
    borderColor: CINZA,
    borderWidth: 1,
    borderRadius: 4,
    marginBottom: 7,
  },
  mediasTitle: {
    backgroundColor: CLARO,
    color: ESCURO,
    fontSize: 7,
    fontFamily: 'Helvetica-Bold',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  mediasRow: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderTopColor: CINZA,
    borderTopWidth: 0.5,
  },
  mediaCat: { flex: 1, fontSize: 6.5 },
  mediaQtd: { width: 45, fontSize: 6.5, textAlign: 'right' as const },
  mediaValor: { width: 70, fontSize: 6.5, textAlign: 'right' as const },
  mediaMedia: { width: 70, fontSize: 6.5, textAlign: 'right' as const, fontFamily: 'Helvetica-Bold', color: ESCURO },

  // Cabeçalho da tabela
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: ESCURO,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    marginBottom: 0,
  },
  th: { fontSize: 6.5, fontFamily: 'Helvetica-Bold', color: '#fff' },
  thRight: { fontSize: 6.5, fontFamily: 'Helvetica-Bold', color: '#fff', textAlign: 'right' as const },
  thCenter: { fontSize: 6.5, fontFamily: 'Helvetica-Bold', color: '#fff', textAlign: 'center' as const },

  // Linhas
  row: {
    flexDirection: 'row',
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottomColor: CINZA,
    borderBottomWidth: 0.5,
  },
  rowAlt: { backgroundColor: CLARO },

  // Colunas — larguras em % (não pt fixo) pra caber tanto em paisagem quanto em
  // retrato; em pt fixo a soma das colunas já estourava sozinha a página retrato
  // (603pt de colunas fixas > 555pt úteis de uma A4 em pé), fazendo o texto
  // desenhar por cima um do outro.
  // Lote/RP/Qtd estreitos e Comprador largo: nome do comprador quebrava em
  // várias linhas enquanto as colunas numéricas sobravam (MacedoLeiloes, chamado #31).
  cLote:     { width: '3.8%' },
  cDes:      { flex: 1 },
  cTat:      { width: '5%' },
  cRaca:     { width: '9.5%' },
  cVend:     { width: '13.3%' },
  cComp:     { width: '18%' },
  cPist:     { width: '10%' },
  cQtd:      { width: '3.2%' },
  // "35.123" cabe; a Descrição (flex) cede o espaço quando a coluna aparece
  cKg:       { width: '5%' },
  cPagar:    { width: '9%' },
  cComissao: { width: '8%' },
  cLiquido:  { width: '9%' },
  // Respiro entre colunas: sem ele a Qtd (à direita) colava na Descrição (à esquerda),
  // e "4" + "4 TERNEIRAS" virava "44 TERNEIRAS"; idem Vlr. a Pagar + Comprador.
  cel:       { paddingHorizontal: 2.5 },

  // Células
  tdNormal:      { fontSize: 7.5 },
  tdNormalRight: { fontSize: 7.5, textAlign: 'right' as const },
  tdSmall:       { fontSize: 7, color: '#555' },
  tdBold:        { fontSize: 7.5, fontFamily: 'Helvetica-Bold' },
  tdBoldRight:   { fontSize: 7.5, fontFamily: 'Helvetica-Bold', textAlign: 'right' as const },

  // Linha de totais
  totaisRow: {
    flexDirection: 'row',
    backgroundColor: ESCURO,
    paddingVertical: 5,
    paddingHorizontal: 4,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    marginTop: 0,
  },
  tdTotLabel:  { fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: '#fff' },
  tdTotVal:    { fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: '#fff', textAlign: 'right' as const },
  tdTotGreen:  { fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: '#fff', textAlign: 'right' as const },
  tdTotOrange: { fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: '#ddd', textAlign: 'right' as const },

  // Agrupamento por leilão (só quando a impressão tem lotes de mais de um leilão)
  grupoHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#ddd',
    paddingVertical: 4,
    paddingHorizontal: 6,
    marginTop: 6,
  },
  grupoTitulo: { fontSize: 8, fontFamily: 'Helvetica-Bold', color: ESCURO },
  grupoInfo:   { fontSize: 7, color: MEDIO },
  subtotalRow: {
    flexDirection: 'row',
    backgroundColor: '#e8e8e8',
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottomColor: CINZA,
    borderBottomWidth: 0.5,
  },
  tdSubLabel: { fontSize: 7, fontFamily: 'Helvetica-Bold', color: ESCURO },
  tdSubVal:   { fontSize: 7, fontFamily: 'Helvetica-Bold', color: ESCURO, textAlign: 'right' as const },

  // Rodapé
  footer: {
    position: 'absolute',
    bottom: 10,
    left: 20,
    right: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopColor: CINZA,
    borderTopWidth: 0.5,
    paddingTop: 3,
  },
  footerText: { fontSize: 6, color: '#aaa' },
});

interface GrupoLeilao {
  chave: string;
  leilao?: string;
  datlei?: string;
  vendas: VendaPDF[];
}

/** Agrupa mantendo a ordem da consulta: cada leilão aparece na posição do seu primeiro lote. */
function agruparPorLeilao(vendas: VendaPDF[]): GrupoLeilao[] {
  const grupos = new Map<string, GrupoLeilao>();
  for (const venda of vendas) {
    const chave = String(venda.idLeilao ?? venda.leilao ?? '');
    if (!grupos.has(chave)) grupos.set(chave, { chave, leilao: venda.leilao, datlei: venda.datlei, vendas: [] });
    grupos.get(chave)!.vendas.push(venda);
  }
  return Array.from(grupos.values());
}

function ConsultaVendasPDF({
  vendas, totais, titulo, empresa, filtrosDesc, logoBase64, colunasVisiveis, orientacao = 'paisagem',
}: Props & { orientacao?: Orientacao }) {
  const nomeEmpresa = empresa || 'Leilões 2026';
  const pageSize: any = orientacao === 'paisagem' ? [841.89, 595.28] : 'A4';
  // Sem filtro de leilão (ex.: só o comprador), os lotes podem ser de vários
  // leilões — aí eles saem agrupados por leilão; com um leilão só, ele vai pro título.
  const grupos = agruparPorLeilao(vendas);
  const variosLeiloes = grupos.length > 1;
  const subtitulo = titulo
    || (variosLeiloes ? `${grupos.length} leilões` : grupos[0]?.leilao)
    || 'Todas as vendas';
  const dataLeilao = variosLeiloes ? null : fmtData(grupos[0]?.datlei);
  const v = (chave: string) => colunasVisiveis
    ? colunasVisiveis.includes(chave)
    : !COLUNAS_CONSULTA_VENDAS_OPCIONAIS.includes(chave);
  // Cabeçalho não pode variar por linha — usa a espécie do primeiro lote, igual à grade on-screen.
  const labelTatuagem = labelRP(vendas[0]?.especies);

  // Uma definição por coluna: cabeçalho, célula, subtotal e total saem sempre na mesma ordem
  type Soma = { qtd: number; kg: number; pagar: number; comissao: number; comissaoVendedor: number; liquido: number };
  const COLS: Record<string, {
    estilo: any; titulo: string; direita?: boolean;
    celula: (x: VendaPDF) => React.ReactNode;
    soma?: (t: Soma) => string; rotulo?: boolean; laranja?: boolean;
  }> = {
    lote:      { estilo: s.cLote, titulo: 'Lote', celula: x => <Text style={[s.tdBold, { color: ESCURO }]}>{quebrarTexto(x.lotexx, 6) || '—'}</Text> },
    qtd:       { estilo: s.cQtd, titulo: 'Qtd', direita: true, celula: x => <Text style={s.tdNormalRight}>{fmtN(x.qtdxxx)}</Text>, soma: t => fmtN(t.qtd) },
    kg:        { estilo: s.cKg, titulo: 'Kg', direita: true, celula: x => <Text style={s.tdNormalRight}>{fmtKg(x.pesoKg)}</Text>, soma: t => fmtKg(t.kg) },
    descricao: { estilo: s.cDes, titulo: 'Descrição', rotulo: true, celula: x => <Text style={s.tdNormal}>{x.deslot || '—'}</Text> },
    tatuagem:  { estilo: s.cTat, titulo: labelTatuagem, celula: x => <Text style={s.tdSmall}>{quebrarTexto(x.rpxxx, 8) || '—'}</Text> },
    raca:      { estilo: s.cRaca, titulo: 'Raça / Espécie', celula: x => <Text style={s.tdSmall}>{[x.descricaoRaca, x.especies].filter(Boolean).join(' / ') || '—'}</Text> },
    valorPagar:{ estilo: s.cPagar, titulo: 'Vlr. a Pagar', direita: true, celula: x => <Text style={s.tdBoldRight}>{fmtR(x.valorPagar)}</Text>, soma: t => fmtR(t.pagar) },
    comprador: { estilo: s.cComp, titulo: 'Comprador', celula: x => <Text style={s.tdNormal}>{x.nomeComprador || '—'}</Text> },
    vendedor:  { estilo: s.cVend, titulo: 'Vendedor', celula: x => <Text style={s.tdNormal}>{x.nomeVendedor || '—'}</Text> },
    pisteiro:  { estilo: s.cPist, titulo: 'Pisteiro', celula: x => <Text style={s.tdSmall}>{x.nomePisteiro || '—'}</Text> },
    comissao:  { estilo: s.cComissao, titulo: 'Com. Comprador', direita: true, laranja: true, celula: x => <Text style={[s.tdNormalRight, { color: ESCURO }]}>{fmtR(x.valorComissao)}</Text>, soma: t => fmtR(t.comissao) },
    comissaoVendedor: { estilo: s.cComissao, titulo: 'Com. Vendedor', direita: true, laranja: true, celula: x => <Text style={[s.tdNormalRight, { color: ESCURO }]}>{fmtR(x.valorComissaoVendedor)}</Text>, soma: t => fmtR(t.comissaoVendedor) },
    liquido:   { estilo: s.cLiquido, titulo: 'Vlr. Líquido', direita: true, celula: x => <Text style={[s.tdBoldRight, { color: '#000' }]}>{fmtR(x.valorLiquido)}</Text>, soma: t => fmtR(t.liquido) },
  };
  const comKg = (totais.pesoTotalKg || 0) > 0;
  const colunas = COLUNAS_CONSULTA_VENDAS.map(c => c.key).filter(k => COLS[k] && v(k) && (k !== 'kg' || comKg));
  // o rótulo "Subtotal"/"TOTAIS" vai na Descrição; sem ela, na primeira coluna sem valor
  const colRotulo = colunas.find(k => COLS[k].rotulo) ?? colunas.find(k => !COLS[k].soma);
  const totaisGerais: Soma = {
    qtd: totais.totalQtd, kg: totais.pesoTotalKg || 0, pagar: totais.totalValor, comissao: totais.totalComissao,
    comissaoVendedor: totais.totalComissaoVendedor ?? 0, liquido: totais.totalLiquido,
  };

  const renderLinha = (venda: VendaPDF, i: number) => (
    <View key={venda.id} style={[s.row, i % 2 === 1 ? s.rowAlt : {}]} wrap={false}>
      {colunas.map(k => <View key={k} style={[COLS[k].estilo, s.cel]}>{COLS[k].celula(venda)}</View>)}
    </View>
  );

  const renderSoma = (t: Soma, rotulo: string, total: boolean) => colunas.map(k => {
    const c = COLS[k];
    const estiloVal = total ? (c.laranja ? s.tdTotOrange : s.tdTotVal) : s.tdSubVal;
    const estiloRot = total ? s.tdTotLabel : s.tdSubLabel;
    return (
      <View key={k} style={[c.estilo, s.cel]}>
        {c.soma ? <Text style={estiloVal}>{c.soma(t)}</Text>
          : <Text style={estiloRot}>{k === colRotulo ? rotulo : ''}</Text>}
      </View>
    );
  });

  return (
    <Document title={`Relatório de Vendas — ${subtitulo}`} author={nomeEmpresa}>
      <Page size={pageSize} style={s.page}>

        {/* Cabeçalho */}
        <View style={s.header} fixed>
          <View style={s.headerLeft}>
            <Image src={logoBase64 || logotipoLocal} style={s.headerLogo} />
            <View style={s.headerTitleBox}>
              <Text style={s.headerTitle}>Mapa de Vendas</Text>
              <Text style={s.headerSub}>{subtitulo}{dataLeilao ? `   ·   Data do Leilão: ${dataLeilao}` : ''}</Text>
              {filtrosDesc ? (
                <Text style={s.headerFiltro}>Filtros: {filtrosDesc}</Text>
              ) : null}
            </View>
          </View>
          <View style={s.headerRight}>
            <Text style={s.headerCount}>
              {vendas.length} lote{vendas.length !== 1 ? 's' : ''}
            </Text>
          </View>
        </View>

        {/* Resumo financeiro */}
        <View style={s.resumo} fixed>
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>Total Lotes</Text>
            <Text style={[s.resumoValor, { color: ESCURO }]}>
              {totais.totalLotes.toLocaleString('pt-BR')}
            </Text>
          </View>
          <View style={s.resumoSep} />
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>Qtd. Total</Text>
            <Text style={[s.resumoValor, { color: ESCURO }]}>
              {fmtN(totais.totalQtd)}
            </Text>
          </View>
          <View style={s.resumoSep} />
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>Valor Total</Text>
            <Text style={[s.resumoValor, { color: ESCURO }]}>
              {fmtR(totais.totalValor)}
            </Text>
          </View>
          {v('comissao') && (
            <>
              <View style={s.resumoSep} />
              <View style={s.resumoItem}>
                <Text style={s.resumoLabel}>Comissão Comprador</Text>
                <Text style={[s.resumoValor, { color: ESCURO }]}>
                  {fmtR(totais.totalComissao)}
                </Text>
              </View>
            </>
          )}
          {v('comissaoVendedor') && (
            <>
              <View style={s.resumoSep} />
              <View style={s.resumoItem}>
                <Text style={s.resumoLabel}>Comissão Vendedor</Text>
                <Text style={[s.resumoValor, { color: ESCURO }]}>
                  {fmtR(totais.totalComissaoVendedor)}
                </Text>
              </View>
            </>
          )}
          {v('comissao') && v('comissaoVendedor') && (
            <>
              <View style={s.resumoSep} />
              <View style={s.resumoItem}>
                <Text style={s.resumoLabel}>Comissão Total</Text>
                <Text style={[s.resumoValor, { color: ESCURO }]}>
                  {fmtR(totais.totalComissao + (totais.totalComissaoVendedor || 0))}
                </Text>
              </View>
            </>
          )}
          <View style={s.resumoSep} />
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>Descontos</Text>
            <Text style={[s.resumoValor, { color: ESCURO }]}>
              {fmtR(totais.totalDesconto)}
            </Text>
          </View>
          <View style={s.resumoSep} />
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>Desc. Fidelidade</Text>
            <Text style={[s.resumoValor, { color: ESCURO }]}>
              {fmtR(totais.totalDescontoFidelidade)}
            </Text>
          </View>
          {(totais.totalCredito || 0) > 0 ? (
            <>
              <View style={s.resumoSep} />
              <View style={s.resumoItem}>
                <Text style={s.resumoLabel}>Crédito</Text>
                <Text style={[s.resumoValor, { color: ESCURO }]}>
                  {fmtR(totais.totalCredito || 0)}
                </Text>
              </View>
            </>
          ) : null}
          <View style={s.resumoSep} />
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>Valor Líquido</Text>
            <Text style={[s.resumoValor, { color: '#000' }]}>
              {fmtR(totais.totalLiquido)}
            </Text>
          </View>
          <View style={s.resumoSep} />
          <View style={s.resumoItem}>
            <Text style={s.resumoLabel}>{labelMediaUnidade(vendas[0]?.especies)}</Text>
            <Text style={[s.resumoValor, { color: ESCURO }]}>
              {fmtR(totais.mediaGeral)}
            </Text>
          </View>
          {totais.mediaKgGeral ? (
            <>
              <View style={s.resumoSep} />
              <View style={s.resumoItem}>
                <Text style={s.resumoLabel}>Total Kg</Text>
                <Text style={[s.resumoValor, { color: ESCURO }]}>{fmtKg(totais.pesoTotalKg)}</Text>
              </View>
              <View style={s.resumoSep} />
              <View style={s.resumoItem}>
                <Text style={s.resumoLabel}>Média/Kg</Text>
                <Text style={[s.resumoValor, { color: ESCURO }]}>{fmtR(totais.mediaKgGeral)}</Text>
              </View>
            </>
          ) : null}
        </View>

        {/* Cabeçalho da tabela */}
        {totais.mediasCategoria?.length ? (
          <View style={s.mediasBox}>
            <Text style={s.mediasTitle}>Médias por Categoria</Text>
            <View style={[s.mediasRow, { backgroundColor: CLARO }]}>
              <Text style={[s.mediaCat, { fontFamily: 'Helvetica-Bold' }]}>Categoria</Text>
              <Text style={[s.mediaQtd, { fontFamily: 'Helvetica-Bold' }]}>Qtd.</Text>
              <Text style={[s.mediaValor, { fontFamily: 'Helvetica-Bold' }]}>Total</Text>
              <Text style={s.mediaMedia}>{labelMediaUnidade(vendas[0]?.especies).replace('Cabeça', 'Cab.')}</Text>
              {totais.mediaKgGeral ? <Text style={s.mediaMedia}>Kg</Text> : null}
              {totais.mediaKgGeral ? <Text style={s.mediaMedia}>Média/Kg</Text> : null}
            </View>
            {totais.mediasCategoria.map(cat => (
              <View key={cat.key} style={s.mediasRow} wrap={false}>
                <Text style={s.mediaCat}>{cat.categoria}</Text>
                <Text style={s.mediaQtd}>{fmtN(cat.qtd)}</Text>
                <Text style={s.mediaValor}>{fmtR(cat.valor)}</Text>
                <Text style={s.mediaMedia}>{fmtR(cat.media)}</Text>
                {totais.mediaKgGeral ? <Text style={s.mediaMedia}>{fmtKg(cat.pesoKg)}</Text> : null}
                {totais.mediaKgGeral ? <Text style={s.mediaMedia}>{fmtR(cat.mediaKg)}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}

        <View style={s.tableHeader} fixed>
          {colunas.map(k => (
            <View key={k} style={[COLS[k].estilo, s.cel]}>
              <Text style={COLS[k].direita ? s.thRight : s.th}>{COLS[k].titulo}</Text>
            </View>
          ))}
        </View>

        {/* Linhas — agrupadas por leilão quando há mais de um */}
        {variosLeiloes
          ? grupos.map(g => {
              const sub = g.vendas.reduce((a, x) => ({
                qtd: a.qtd + (x.qtdxxx || 0),
                kg: a.kg + (x.pesoKg || 0),
                pagar: a.pagar + (x.valorPagar || 0),
                comissao: a.comissao + (x.valorComissao || 0),
                comissaoVendedor: a.comissaoVendedor + (x.valorComissaoVendedor || 0),
                liquido: a.liquido + (x.valorLiquido || 0),
              }), { qtd: 0, kg: 0, pagar: 0, comissao: 0, comissaoVendedor: 0, liquido: 0 });
              return (
                <View key={g.chave}>
                  {/* minPresenceAhead: não deixa a faixa do leilão sozinha no pé da página */}
                  <View style={s.grupoHeader} wrap={false} minPresenceAhead={40}>
                    <Text style={s.grupoTitulo}>Leilão: {g.leilao || '—'}</Text>
                    <Text style={s.grupoInfo}>
                      {fmtData(g.datlei) ? `Data: ${fmtData(g.datlei)}   ·   ` : ''}{g.vendas.length} lote{g.vendas.length !== 1 ? 's' : ''}
                    </Text>
                  </View>
                  {g.vendas.map((venda, i) => renderLinha(venda, i))}
                  <View style={s.subtotalRow} wrap={false}>
                    {renderSoma(sub, 'Subtotal do leilão', false)}
                  </View>
                </View>
              );
            })
          : vendas.map((venda, i) => renderLinha(venda, i))}

        {/* Linha de totais */}
        {vendas.length > 0 && (
          <View style={s.totaisRow}>
            {renderSoma(totaisGerais, 'TOTAIS', true)}
          </View>
        )}

        {/* Rodapé */}
        <View style={s.footer} fixed>
          <Text style={s.footerText}>{nomeEmpresa} — Sistema de Gestão</Text>
          <Text
            style={s.footerText}
            render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`}
          />
        </View>

      </Page>
    </Document>
  );
}

export function BotaoBaixarPDFVendas({ vendas, totais, titulo, empresa, filtrosDesc, logoBase64 }: Props) {
  const [orientacao, setOrientacao] = useState<Orientacao>('paisagem');
  const nomeArquivo = `consulta-vendas-${new Date().toISOString().slice(0, 10)}.pdf`;
  return (
    <Space size={4}>
      <Radio.Group
        value={orientacao}
        onChange={e => setOrientacao(e.target.value)}
        optionType="button"
        buttonStyle="solid"
        size="small"
      >
        <Radio.Button value="retrato">Retrato</Radio.Button>
        <Radio.Button value="paisagem">Paisagem</Radio.Button>
      </Radio.Group>
      <PDFDownloadLink
        document={
          <ConsultaVendasPDF
            vendas={vendas}
            totais={totais}
            titulo={titulo}
            empresa={empresa}
            filtrosDesc={filtrosDesc}
            logoBase64={logoBase64}
            orientacao={orientacao}
          />
        }
        fileName={nomeArquivo}
        style={{ textDecoration: 'none' }}
      >
        {({ loading }) => (
          <Button icon={<PrinterOutlined />} loading={loading} disabled={vendas.length === 0}>
            {loading ? 'Gerando PDF...' : 'Imprimir PDF'}
          </Button>
        )}
      </PDFDownloadLink>
    </Space>
  );
}

export default ConsultaVendasPDF;

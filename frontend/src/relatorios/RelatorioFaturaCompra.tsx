import { Document, Page, Text, View, StyleSheet, Image } from '@react-pdf/renderer';
import logotipoLocal from '../assets/LogotipoMacedoLeiloes.png';
import { fmtDocumento } from '../utils/documento';
import { labelRP, labelSBB, unidadeAnimal, CATEGORIAS_LOTE } from '../utils/lote';
import { linhaPeso } from './pesoLote';
import { valorExtenso } from './promissoriaUtils';
import { mostrarNomeEmpresaNoCabecalho } from './preferenciasRelatorio';

export interface Avalista {
  nome: string;
  documento?: string;
  endereco?: string;
}

export interface FaturaData {
  id: number;
  codnot?: string;
  datlan: string;
  leilao?: string;
  datlei?: string;
  /** Nome do leiloeiro (LEILOES.LEILOE) */
  leiloeiro?: string;
  cidadeLeilao?: string;
  estadoLeilao?: string;
  /** 'S' = leilão exige avalista na promissória */
  avalistaObrigatorio?: string;
  /** Digitados na tela antes de gerar a promissória (não vêm do banco) */
  avalistas?: Avalista[];
  lote?: {
    lotexx?: string;
    deslot?: string;
    rpxxx?: string;
    sbbxxx?: string;
    pesoxx?: number;
    /** true = PESOXX é o peso total do lote (Knorr); false = por cabeça */
    pesoLoteTotal?: boolean;
    catego?: string;
    descricaoRaca?: string;
    especies?: string;
    qtdxxx?: number;
    vlrpar?: number;
    vlrtot?: number;
    vlrdes?: number;
    comiss?: number;
    comissVendedor?: number;
    datnas?: string;
    obslot?: string;
    pelagem?: string;
    nomeVendedor?: string;
    cpfVendedor?: string;
    cnpjVendedor?: string;
    endereVendedor?: string;
    bairroVendedor?: string;
    cepVendedor?: string;
    celularVendedor?: string;
    telresVendedor?: string;
    emailVendedor?: string;
    cidadeVendedor?: string;
    estadoVendedor?: string;
  };
  compradores: Array<{
    id: number;
    nomexx?: string;
    cpfxxx?: string;
    cnpjxx?: string;
    endere?: string;
    bairro?: string;
    cepxxx?: string;
    celu1?: string;
    emailx?: string;
    nomeCidade?: string;
    nomeEstado?: string;
    percen?: number;
    valorOriginal?: number;
    valorPagar?: number;
    valorDesconto?: number;
    valorDescontoFidelidade?: number;
    tipoDescontoFidelidade?: 'P' | 'V' | null;
    descontoFidelidade?: number;
    valorCredito?: number;
    valorComissao?: number;
    comissao?: number;
    valorComissaoVendedor?: number;
    comissaoVendedor?: number;
    formaPagamento?: string;
    desfin?: string;
    qtdparCond?: number | null;
    nomePropriedade?: string;
    cidadeProp?: string;
    inscricaoProp?: string;
    localidadeProp?: string;
    estadoProp?: string;
    parcelas: Array<{
      ordxxx?: string;
      datven?: string;
      vlrpar?: number;
      pripar?: string;
    }>;
  }>;
}

export type VarianteFatura = 'comprador' | 'sindicato' | 'vendedor';

const TITULO_VARIANTE: Record<VarianteFatura, string> = {
  comprador: 'FATURA DE COMPRA',
  sindicato: 'FATURA',
  vendedor:  'FATURA DE VENDA',
};

interface Props {
  dados: FaturaData;
  empresa?: string;
  variante?: VarianteFatura;
  logoBase64?: string | null;
}

const PRETO  = '#000';
const ESCURO = '#222';
const MEDIO  = '#555';
const CINZA  = '#bbb';
const CLARO  = '#f0f0f0';
const CATEGO = CATEGORIAS_LOTE;

const fmtR = (v?: number | null) =>
  v != null && v !== 0
    ? `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';

/** Mostra o valor bruto digitado no desconto de fidelidade (% ou R$), não o valor calculado. */
export const fmtFidelidade = (tipo?: 'P' | 'V' | null, valor?: number | null) => {
  if (!tipo || valor == null || valor <= 0) return undefined;
  return tipo === 'P'
    ? `${valor}%`
    : `R$ ${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const s = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 8,
    color: ESCURO,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 18,
    backgroundColor: '#fff',
  },

  // ── Cabeçalho do documento ──
  docHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomColor: PRETO,
    borderBottomWidth: 2,
    paddingBottom: 5,
    marginBottom: 6,
  },
  docHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // Retangular: o logo da Macedo é horizontal e num quadrado de 48 saía minúsculo (dez/2026)
  docLogo: { width: 140, height: 50, objectFit: 'contain' },
  docEmpresa: { fontSize: 10, fontFamily: 'Helvetica-Bold', color: PRETO },
  docHeaderRight: { alignItems: 'flex-end' },
  docTitulo: { fontSize: 14, fontFamily: 'Helvetica-Bold', color: PRETO, letterSpacing: 0.5 },
  docNumero: { fontSize: 8, color: ESCURO, fontFamily: 'Helvetica-Bold', marginTop: 2 },
  docData: { fontSize: 6.5, color: MEDIO, marginTop: 1 },

  // ── Leilão ──
  leilaoBox: {
    // Faixa clara com borda: a tarja preta saía escura demais na impressão (Macedo, dez/2026)
    backgroundColor: '#fff', borderWidth: 0.75, borderColor: '#000',
    borderRadius: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  leilaoLabel: { fontSize: 5.5, color: '#555', textTransform: 'uppercase', letterSpacing: 0.5 },
  leilaoNome:  { fontSize: 9, fontFamily: 'Helvetica-Bold', color: '#000', marginTop: 1 },
  leilaoData:  { fontSize: 7.5, color: '#000', fontFamily: 'Helvetica-Bold' },

  // ── Duas colunas ──
  duasColunas: { flexDirection: 'row', gap: 6, marginBottom: 5 },
  colLote:    { flex: 1.1, backgroundColor: CLARO, borderRadius: 3, padding: 6, borderColor: CINZA, borderWidth: 0.5 },
  colVendedor:{ flex: 1,   backgroundColor: CLARO, borderRadius: 3, padding: 6, borderColor: CINZA, borderWidth: 0.5 },

  secLabel: {
    fontSize: 5, fontFamily: 'Helvetica-Bold', color: ESCURO,
    textTransform: 'uppercase', letterSpacing: 0.8,
    marginBottom: 3, paddingBottom: 2,
    borderBottomColor: CINZA, borderBottomWidth: 0.5,
  },
  secLabelOrange: {
    fontSize: 5, fontFamily: 'Helvetica-Bold', color: ESCURO,
    textTransform: 'uppercase', letterSpacing: 0.8,
    marginBottom: 3, paddingBottom: 2,
    borderBottomColor: CINZA, borderBottomWidth: 0.5,
  },
  loteNum:   { fontSize: 12, fontFamily: 'Helvetica-Bold', color: PRETO, marginBottom: 1 },
  loteDes:   { fontSize: 8,  fontFamily: 'Helvetica-Bold', color: PRETO, marginBottom: 1 },
  loteInfo:  { fontSize: 6.5, color: MEDIO, marginBottom: 1 },
  loteRaca:  { fontSize: 6.5, color: MEDIO, marginBottom: 1 },
  nomeXX:    { fontSize: 8, fontFamily: 'Helvetica-Bold', color: PRETO, marginBottom: 1 },
  cpfXX:     { fontSize: 7, color: ESCURO, marginBottom: 1 },
  endereco:  { fontSize: 7, color: MEDIO, marginBottom: 1 },
  telefone:  { fontSize: 7, color: MEDIO, marginTop: 2 },

  // ── Comprador ──
  compradorBox: {
    backgroundColor: CLARO,
    borderRadius: 3,
    borderColor: CINZA,
    borderWidth: 0.5,
    padding: 5,
    marginBottom: 5,
  },
  compradorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 3,
  },
  compradorEsq: { flex: 1 },
  compradorDir: { alignItems: 'flex-end' },
  percTag: {
    backgroundColor: ESCURO,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  percText: { fontSize: 7, color: '#fff', fontFamily: 'Helvetica-Bold' },
  comprLabelGreen: {
    fontSize: 5, fontFamily: 'Helvetica-Bold', color: ESCURO,
    textTransform: 'uppercase', letterSpacing: 0.8,
    marginBottom: 3, paddingBottom: 2,
    borderBottomColor: CINZA, borderBottomWidth: 0.5,
  },

  // ── Recibos por extenso (iguais aos da Fatura Unificada) ──
  reciboBox: {
    borderColor: PRETO, borderWidth: 0.5, borderRadius: 3,
    padding: 6, marginBottom: 4,
  },
  reciboLabel: { fontSize: 6, color: MEDIO, marginBottom: 2 },
  reciboNome: { fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: PRETO, marginBottom: 3 },
  reciboExtenso: { fontSize: 7, color: ESCURO, fontStyle: 'italic' },

  // ── Acerto ──
  acertoBox: {
    backgroundColor: '#fafafa',
    borderRadius: 3,
    borderColor: CINZA,
    borderWidth: 0.5,
    padding: '4 6',
    marginBottom: 5,
  },
  acertoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 0 },
  acertoItem: { width: '33%', marginBottom: 3 },
  acertoLabel:{ fontSize: 5.5, color: MEDIO, marginBottom: 1 },
  acertoValor:      { fontSize: 8, fontFamily: 'Helvetica-Bold', color: PRETO },
  acertoValorBlue:  { fontSize: 8, fontFamily: 'Helvetica-Bold', color: PRETO },
  acertoValorGreen: { fontSize: 8, fontFamily: 'Helvetica-Bold', color: PRETO },
  acertoValorOrange:{ fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: ESCURO },
  acertoValorRed:   { fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: ESCURO },

  // ── Parcelas (4 colunas) ──
  parcelasBox: {
    borderRadius: 3,
    borderColor: CINZA,
    borderWidth: 0.5,
    marginBottom: 5,
    overflow: 'hidden',
  },
  parcelasHeader: {
    backgroundColor: ESCURO,
    flexDirection: 'row',
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  thP: { fontSize: 6, fontFamily: 'Helvetica-Bold', color: '#fff' },
  thPRight: { fontSize: 6, fontFamily: 'Helvetica-Bold', color: '#fff', textAlign: 'right' as const },

  // linha de 4 grupos
  parcRow3: {
    flexDirection: 'row',
    paddingVertical: 1.5,
    paddingHorizontal: 4,
    borderBottomColor: CLARO,
    borderBottomWidth: 0.5,
  },
  parcRowAlt: { backgroundColor: '#fafafa' },
  cGrupo:    { flex: 1, flexDirection: 'row' },
  cGrupoSep: { borderLeftColor: CINZA, borderLeftWidth: 0.5, paddingLeft: 3 },
  cNumP:  { width: 20 },
  cDatP:  { flex: 1 },
  cVlrP:  { width: 56, textAlign: 'right' as const },

  tdP:      { fontSize: 6.5, color: ESCURO },
  tdPRight: { fontSize: 6.5, color: ESCURO, textAlign: 'right' as const },
  tdPBold:  { fontSize: 6.5, fontFamily: 'Helvetica-Bold', color: PRETO },
  semParcelas: { padding: 10, textAlign: 'center' as const, fontSize: 7.5, color: CINZA, fontStyle: 'italic' },

  parcelasTotal: {
    backgroundColor: CLARO,
    flexDirection: 'row',
    paddingVertical: 3,
    paddingHorizontal: 4,
  },

  // ── Propriedade ──
  propBox: {
    backgroundColor: CLARO,
    borderRadius: 3,
    borderColor: CINZA,
    borderWidth: 0.5,
    padding: 5,
    marginTop: 5,
  },
  propLabel: { fontSize: 5.5, color: ESCURO, fontFamily: 'Helvetica-Bold', textTransform: 'uppercase', marginBottom: 3 },
  propText:  { fontSize: 7, color: MEDIO, marginBottom: 1 },

  // ── Assinaturas ──
  assinaturas: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 6,
    borderTopColor: CINZA,
    borderTopWidth: 0.5,
  },
  assinaturaItem: { flex: 1, alignItems: 'center', marginHorizontal: 8 },
  assinaturaLinha: { borderTopColor: ESCURO, borderTopWidth: 0.5, width: '80%', marginBottom: 3 },
  assinaturaNome: { fontSize: 7, color: ESCURO, textAlign: 'center' as const },
  assinaturaRole: { fontSize: 6.5, color: MEDIO, textAlign: 'center' as const },

  // ── Rodapé ──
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
  footerText: { fontSize: 6, color: CINZA },
});

function InfoItem({ label, value, style }: { label: string; value?: string | null; style?: any }) {
  return (
    <View style={s.acertoItem}>
      <Text style={s.acertoLabel}>{label}</Text>
      <Text style={style || s.acertoValor}>{value || '—'}</Text>
    </View>
  );
}

function SecaoVendedor({ lote }: { lote: NonNullable<FaturaData['lote']> }) {
  const ende = [lote.endereVendedor, lote.bairroVendedor].filter(Boolean).join(', ');
  const cid  = [lote.cidadeVendedor, lote.estadoVendedor].filter(Boolean).join(' — ');
  const tel  = lote.celularVendedor || lote.telresVendedor;
  return (
    <View style={s.colVendedor}>
      <Text style={s.secLabelOrange}>Vendedor</Text>
      <Text style={s.nomeXX}>{lote.nomeVendedor || '—'}</Text>
      <Text style={s.cpfXX}>{fmtDocumento(lote.cpfVendedor, lote.cnpjVendedor)}</Text>
      {ende ? <Text style={s.endereco}>{ende}</Text> : null}
      {cid  ? <Text style={s.endereco}>{cid}{lote.cepVendedor ? `  CEP ${lote.cepVendedor}` : ''}</Text> : null}
      {tel  ? <Text style={s.telefone}>Tel: {tel}</Text> : null}
      {lote.emailVendedor ? <Text style={s.telefone}>{lote.emailVendedor}</Text> : null}
    </View>
  );
}

function SecaoLote({ lote }: { lote: NonNullable<FaturaData['lote']> }) {
  return (
    <View style={s.colLote}>
      <Text style={s.secLabel}>Lote</Text>
      <Text style={s.loteNum}>{lote.lotexx || '—'}</Text>
      <Text style={s.loteDes}>{lote.deslot || '—'}</Text>
      <Text style={s.loteRaca}>{[lote.descricaoRaca, lote.especies].filter(Boolean).join(' / ') || ''}</Text>
      {lote.rpxxx   ? <Text style={s.loteInfo}>{labelRP(lote.especies)}: {lote.rpxxx}</Text> : null}
      {lote.sbbxxx  ? <Text style={s.loteInfo}>{labelSBB(lote.especies)}: {lote.sbbxxx}</Text> : null}
      {lote.catego  ? <Text style={s.loteInfo}>Sexo: {CATEGO[lote.catego] || lote.catego}</Text> : null}
      {linhaPeso(lote.pesoxx, lote.pesoLoteTotal, lote.vlrtot) ? <Text style={s.loteInfo}>{linhaPeso(lote.pesoxx, lote.pesoLoteTotal, lote.vlrtot)}</Text> : null}
      <Text style={s.loteInfo}>
        Qtd: {lote.qtdxxx != null ? Number(lote.qtdxxx).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—'} {unidadeAnimal(lote.especies, lote.qtdxxx)}
      </Text>
    </View>
  );
}

function SecaoComprador({ comp, index, variante }: { comp: FaturaData['compradores'][0]; index: number; variante: VarianteFatura }) {
  // sem wrap={false} para que seções longas (muitas parcelas) quebrem normalmente entre páginas
  const ende = [comp.endere, comp.bairro].filter(Boolean).join(', ');
  const cid  = [comp.nomeCidade, comp.nomeEstado].filter(Boolean).join(' — ');
  const totalParcelas = comp.parcelas.reduce((s, p) => s + (p.vlrpar || 0), 0);

  return (
    <View>
      {/* Dados do comprador */}
      <View style={s.compradorBox}>
        <View style={s.compradorHeader}>
          <View style={s.compradorEsq}>
            <Text style={s.comprLabelGreen}>
              Comprador{index > 0 ? ` ${index + 1}` : ''}
            </Text>
            <Text style={s.nomeXX}>{comp.nomexx || '—'}</Text>
            <Text style={s.cpfXX}>{fmtDocumento(comp.cpfxxx, comp.cnpjxx)}</Text>
            {ende ? <Text style={s.endereco}>{ende}</Text> : null}
            {cid  ? <Text style={s.endereco}>{cid}{comp.cepxxx ? `  CEP ${comp.cepxxx}` : ''}</Text> : null}
            {comp.celu1  ? <Text style={s.telefone}>Tel: {comp.celu1}</Text> : null}
            {comp.emailx ? <Text style={s.telefone}>{comp.emailx}</Text> : null}
          </View>
          {comp.percen != null && comp.percen !== 100 ? (
            <View style={s.compradorDir}>
              <View style={s.percTag}>
                <Text style={s.percText}>{comp.percen}%</Text>
              </View>
            </View>
          ) : null}
        </View>

        {/* Propriedade */}
        {comp.nomePropriedade || comp.inscricaoProp ? (
          <View style={s.propBox}>
            <Text style={s.propLabel}>Propriedade</Text>
            {comp.nomePropriedade ? <Text style={s.propText}>{comp.nomePropriedade}</Text> : null}
            {comp.inscricaoProp ? <Text style={s.propText}>Inscrição Estadual: {comp.inscricaoProp}</Text> : null}
            {comp.localidadeProp ? <Text style={s.propText}>{comp.localidadeProp}</Text> : null}
            {comp.cidadeProp ? (
              <Text style={s.propText}>
                {comp.cidadeProp}{comp.estadoProp ? `/${comp.estadoProp}` : ''}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* Dados do acerto */}
      <View style={s.acertoBox}>
        <Text style={[s.secLabel, { marginBottom: 8 }]}>Dados do Acerto</Text>
        <View style={s.acertoGrid}>
          <InfoItem label="Cond. Pagamento" value={comp.desfin} />
          <InfoItem label="Fidelidade" value={fmtFidelidade(comp.tipoDescontoFidelidade, comp.descontoFidelidade)} />
          <InfoItem label="Valor Total" value={fmtR(comp.valorOriginal)} style={s.acertoValorBlue} />
          {variante === 'vendedor' ? (
            <>
              <InfoItem label="Comissão Vendedor" value={comp.comissaoVendedor != null ? `${comp.comissaoVendedor}%` : '—'} style={s.acertoValorOrange} />
              <InfoItem label="Vlr. Comissão Vendedor" value={fmtR(comp.valorComissaoVendedor)} style={s.acertoValorOrange} />
            </>
          ) : (
            <>
              <InfoItem label="Comissão" value={comp.comissao != null ? `${comp.comissao}%` : '—'} style={s.acertoValorOrange} />
              <InfoItem label="Vlr. Comissão" value={fmtR(comp.valorComissao)} style={s.acertoValorOrange} />
            </>
          )}
          <InfoItem label="Desconto" value={fmtR(comp.valorDesconto)} style={s.acertoValorRed} />
          <InfoItem label="Desconto Fidelidade" value={fmtR(comp.valorDescontoFidelidade)} style={s.acertoValorRed} />
          {(comp.valorCredito || 0) > 0 && <InfoItem label="Crédito" value={fmtR(comp.valorCredito)} style={s.acertoValorRed} />}
          <InfoItem label="Valor Líquido" value={fmtR(comp.valorPagar)} style={s.acertoValorGreen} />
        </View>
      </View>

      {/* Parcelas — 3 colunas */}
      {(() => {
        const parc = comp.parcelas;
        const linhas: (typeof parc[0] | null)[][] = [];
        for (let i = 0; i < parc.length; i += 3) {
          linhas.push([parc[i] || null, parc[i+1] || null, parc[i+2] || null]);
        }
        return (
          <View style={s.parcelasBox}>
            <View style={s.parcelasHeader}>
              {[0, 1, 2].map(c => (
                <View key={c} style={[s.cGrupo, c > 0 ? s.cGrupoSep : {}]}>
                  <View style={s.cNumP}><Text style={s.thP}>#</Text></View>
                  <View style={s.cDatP}><Text style={s.thP}>Vencimento</Text></View>
                  <View style={s.cVlrP}><Text style={s.thPRight}>Valor</Text></View>
                </View>
              ))}
            </View>

            {parc.length === 0 ? (
              <Text style={s.semParcelas}>Parcelas ainda não geradas</Text>
            ) : (
              linhas.map((linha, li) => (
                <View key={li} wrap={false} style={[s.parcRow3, li % 2 === 1 ? s.parcRowAlt : {}]}>
                  {linha.map((p, ci) => (
                    <View key={ci} style={[s.cGrupo, ci > 0 ? s.cGrupoSep : {}]}>
                      {p ? (
                        <View style={{ flexDirection: 'row', flex: 1 }}>
                          <View style={s.cNumP}>
                            <Text style={p.pripar === 'S' ? s.tdPBold : s.tdP}>
                              {p.ordxxx || String(li * 3 + ci + 1).padStart(2, '0')}
                            </Text>
                          </View>
                          <View style={s.cDatP}>
                            <Text style={p.pripar === 'S' ? s.tdPBold : s.tdP}>{p.datven || '—'}</Text>
                          </View>
                          <View style={s.cVlrP}>
                            <Text style={p.pripar === 'S' ? s.tdPBold : s.tdPRight}>{fmtR(p.vlrpar)}</Text>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>
              ))
            )}

            {parc.length > 0 && (
              <View style={s.parcelasTotal}>
                <Text style={{ fontSize: 7, fontFamily: 'Helvetica-Bold', flex: 1 }}>
                  {(() => { const q = comp.qtdparCond ?? parc.length; return `TOTAL — ${q} parcela${q !== 1 ? 's' : ''}`; })()}
                </Text>
                <Text style={{ fontSize: 7, fontFamily: 'Helvetica-Bold' }}>{fmtR(totalParcelas)}</Text>
              </View>
            )}
          </View>
        );
      })()}

      <TotaisERecibos comp={comp} variante={variante} />
    </View>
  );
}

// Totais e recibos por extenso — mesma conta e mesmo visual da Fatura Unificada
// (dadosFaturaUnificada no backend), para a fatura individual da tela de Vendas
// não sair sem a entrada e a comissão (chamado MacedoLeiloes #34, dez/2026).
function TotaisERecibos({ comp, variante }: { comp: FaturaData['compradores'][0]; variante: VarianteFatura }) {
  const valorOriginal = comp.valorOriginal || 0;
  const valorPagar    = comp.valorPagar || 0;
  const primeira      = comp.parcelas.find(p => p.pripar === 'S');
  const valorSinal    = primeira ? (primeira.vlrpar || 0) : 0;
  const aVista        = primeira != null && Math.abs(valorSinal - valorPagar) < 0.01;
  // Acerto Direto não gera parcelas: não vira promissória
  const promissorias  = comp.parcelas.length > 0 ? valorPagar - valorSinal : 0;
  const comissao      = comp.valorComissao || 0;

  if (variante === 'vendedor') {
    const comissaoVen = comp.valorComissaoVendedor || 0;
    const liquido = valorOriginal - comissaoVen - (comp.valorDesconto || 0) - (comp.valorDescontoFidelidade || 0) - (comp.valorCredito || 0);
    return (
      <View wrap={false} style={s.acertoBox}>
        <Text style={[s.secLabel, { marginBottom: 6 }]}>Totais</Text>
        <View style={s.acertoGrid}>
          <InfoItem label="Total Vendido" value={fmtR(valorOriginal)} />
          <InfoItem label="Total Comissão do Vendedor" value={fmtR(comissaoVen)} />
          <InfoItem label="Total Desconto Fidelidade" value={fmtR(comp.valorDescontoFidelidade)} />
          {(comp.valorCredito || 0) > 0 && <InfoItem label="Total Crédito" value={fmtR(comp.valorCredito)} />}
          <InfoItem label="Total Líquido ao Vendedor" value={fmtR(liquido)} />
        </View>
      </View>
    );
  }

  return (
    <View wrap={false}>
      <View style={s.acertoBox}>
        <Text style={[s.secLabel, { marginBottom: 6 }]}>Totais</Text>
        <View style={s.acertoGrid}>
          <InfoItem label="Total da Compra" value={fmtR(valorOriginal)} />
          <InfoItem label="Total Pagto. à Vista" value={fmtR(aVista ? valorPagar : 0)} />
          <InfoItem label="Total em Promissórias" value={fmtR(promissorias)} />
          <InfoItem label="Total do Sinal / 1ª Parcela(s)" value={fmtR(valorSinal)} />
          <InfoItem label="Total da Comissão" value={fmtR(comissao)} />
          <InfoItem label="Total Desconto p/ Pagto. à Vista" value={fmtR(comp.valorDesconto)} />
          <InfoItem label="Total Desconto Fidelidade" value={fmtR(comp.valorDescontoFidelidade)} />
          {(comp.valorCredito || 0) > 0 && <InfoItem label="Total Crédito" value={fmtR(comp.valorCredito)} />}
        </View>
      </View>
      {valorSinal > 0.01 ? (
        <View style={s.reciboBox}>
          <Text style={s.reciboLabel}>Recebemos de:</Text>
          <Text style={s.reciboNome}>{comp.nomexx || '—'}</Text>
          <Text style={s.reciboLabel}>a quantia de, referente ao pagamento do sinal - 1ª parcela(s):</Text>
          <Text style={s.reciboExtenso}>{valorExtenso(valorSinal)}</Text>
        </View>
      ) : null}
      {comissao > 0.01 ? (
        <View style={s.reciboBox}>
          <Text style={s.reciboLabel}>Recebemos de:</Text>
          <Text style={s.reciboNome}>{comp.nomexx || '—'}</Text>
          <Text style={s.reciboLabel}>a quantia de, referente ao pagamento da comissão à leiloeira:</Text>
          <Text style={s.reciboExtenso}>{valorExtenso(comissao)}</Text>
        </View>
      ) : null}
    </View>
  );
}

function FaturaCompraPDF({ dados, empresa, variante = 'comprador', logoBase64 }: Props) {
  const nomeEmpresa = empresa || 'Leilões 2026';

  return (
    <Document
      title={`${TITULO_VARIANTE[variante]} #${dados.id}${dados.codnot ? ` — ${dados.codnot}` : ''}`}
      author={nomeEmpresa}
    >
      <Page size="A4" style={s.page}>

        {/* Cabeçalho */}
        <View style={s.docHeader}>
          <View style={s.docHeaderLeft}>
            <Image src={logoBase64 || logotipoLocal} style={s.docLogo} />
            {mostrarNomeEmpresaNoCabecalho() ? <Text style={s.docEmpresa}>{nomeEmpresa}</Text> : null}
          </View>
          <View style={s.docHeaderRight}>
            <Text style={s.docTitulo}>{TITULO_VARIANTE[variante]}</Text>
            {dados.codnot ? <Text style={s.docNumero}>Boleto Nº {dados.codnot}</Text> : null}
            <Text style={s.docData}>
              Código #{dados.id}
            </Text>
          </View>
        </View>

        {/* Leilão */}
        <View style={s.leilaoBox}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={s.leilaoLabel}>Leilão</Text>
            <Text style={s.leilaoNome}>{dados.leilao || '—'}</Text>
            {/* Cidade do leilão, como no Delphi */}
            {dados.cidadeLeilao ? <Text style={{ fontSize: 7, color: '#333', marginTop: 1 }}>{dados.cidadeLeilao}{dados.estadoLeilao ? `/${dados.estadoLeilao}` : ''}</Text> : null}
          </View>
          {/* Leiloeiro, nº da nota e data sempre no cabeçalho, como na Nota de Venda do Delphi (Macedo, dez/2026) */}
          <View style={{ flexDirection: 'row', gap: 16 }}>
            {dados.leiloeiro ? (
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.leilaoLabel}>Leiloeiro</Text>
                <Text style={s.leilaoData}>{dados.leiloeiro}</Text>
              </View>
            ) : null}
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={s.leilaoLabel}>Nº Nota</Text>
              <Text style={s.leilaoData}>{dados.codnot || dados.id}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={s.leilaoLabel}>Data do Leilão</Text>
              <Text style={s.leilaoData}>{dados.datlei || '—'}</Text>
            </View>
          </View>
        </View>

        {/* Lote + Vendedor */}
        {dados.lote ? (
          <View style={s.duasColunas}>
            <SecaoLote  lote={dados.lote} />
            <SecaoVendedor lote={dados.lote} />
          </View>
        ) : null}

        {/* Compradores */}
        {dados.compradores.map((comp, i) => (
          <SecaoComprador key={comp.id} comp={comp} index={i} variante={variante} />
        ))}

        {/* Assinaturas — na fatura de vendedor só o vendedor assina (não interessa
            a ele a assinatura do comprador); na fatura de comprador, o inverso. */}
        <View wrap={false} style={s.assinaturas}>
          {variante !== 'vendedor' && dados.compradores.slice(0, 2).map((comp, i) => (
            <View key={i} style={s.assinaturaItem}>
              <View style={s.assinaturaLinha} />
              <Text style={s.assinaturaNome}>{comp.nomexx || 'Comprador'}</Text>
              <Text style={s.assinaturaRole}>Comprador</Text>
            </View>
          ))}
          {variante !== 'comprador' && (
            <View style={s.assinaturaItem}>
              <View style={s.assinaturaLinha} />
              <Text style={s.assinaturaNome}>{dados.lote?.nomeVendedor || 'Vendedor'}</Text>
              <Text style={s.assinaturaRole}>Vendedor</Text>
            </View>
          )}
        </View>

        {/* Rodapé */}
        <View style={s.footer} fixed>
          <Text style={s.footerText}>{nomeEmpresa}</Text>
          <Text
            style={s.footerText}
            render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`}
          />
        </View>

      </Page>
    </Document>
  );
}

export default FaturaCompraPDF;

// Preferências dos relatórios em PDF que vêm de Configuracoes (por banco).
// Os PDFs são montados em dezenas de lugares e não recebem o contexto React:
// o ConfigProvider grava aqui ao carregar as configurações e cada relatório lê
// na hora de montar o documento.

let nomeEmpresaAoLadoDoLogo = true;

/** Chamado pelo ConfigProvider: 'N' em Configuracoes.NOME_EMPRESA_RELATORIOS esconde o nome. */
export function definirNomeEmpresaRelatorios(valor?: string | null) {
  nomeEmpresaAoLadoDoLogo = valor !== 'N';
}

let codigoEmpresa: number | null = null;

/** Chamado pelo ConfigProvider com Configuracoes.CODIGO_EMPRESA (1 Macedo, 2 Agenda, 3 Knorr, 4 G2). */
export function definirCodigoEmpresa(valor?: number | null) {
  codigoEmpresa = valor ?? null;
}

/**
 * Título da promissória, igual ao Delphi (MainModule.promissoriaRelAfterPrint):
 * "NOTA DE VENDA" para todos, e o título longo só para CODIGO_EMPRESA = 3 (Knorr).
 */
export function tituloPromissoria(): string {
  return codigoEmpresa === 3 ? 'NOTA PROMISSÓRIA ÚNICA - VINCULADA À NOTA DE LEILÃO' : 'NOTA DE VENDA';
}

/**
 * Mostrar o nome da empresa ao lado do logo no cabeçalho? Clientes cujo logo já
 * traz o nome (ex.: Macedo) desligam em Configurações → Relatórios.
 */
export function mostrarNomeEmpresaNoCabecalho(): boolean {
  return nomeEmpresaAoLadoDoLogo;
}

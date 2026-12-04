import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import api from '../services/api';
import { useBanco } from './BancoContext';
import { definirNomeEmpresaRelatorios, definirCodigoEmpresa } from '../relatorios/preferenciasRelatorio';
import logotipoMacedo from '../assets/LogotipoMacedoLeiloes.png';
import logotipoKnorr from '../assets/LogotipoKnorrLeiloes.png';
import logotipoAgenda from '../assets/LogotipoAgendaRemates.png';

// Fallback local usado quando o banco do tenant ainda não tem um Logotipo configurado
// (ou o cadastro em Configuracoes/S3 falha) — evita cair no logo genérico da Macedo
// para tenants que já têm identidade visual própria.
const LOGOS_POR_BANCO: Record<string, string> = {
  knorr: logotipoKnorr,
  agendaremates: logotipoAgenda,
};

function logoFallbackPorBanco(banco: string): string {
  return LOGOS_POR_BANCO[banco.toLowerCase()] || logotipoMacedo;
}

export interface Configuracoes {
  empresa: string;
  empresaEndereco: string;
  logotipo: string;
  logoUrl: string;
  bucket: string;
  corMenuTop: string;
  corMenuBottom: string;
  corLetraTop: string;
  corLetraBottom: string;
  /** Logotipo em data URI (base64), pronto para embutir em PDFs (@react-pdf/renderer). */
  logoBase64: string | null;
  /** 'S' = o Peso do lote é o total do lote (Knorr); senão é por cabeça */
  pesoLoteTotal?: string;
  /** 'N' = relatórios mostram só o logo, sem o nome da empresa ao lado */
  nomeEmpresaRelatorios?: string;
  /** Busca de novo configurações e logotipo (ex.: depois de trocar o logo). */
  recarregar?: () => void;
}

const defaultConfig: Configuracoes = {
  empresa: 'Leilões 2026',
  empresaEndereco: '',
  logotipo: '',
  logoUrl: '',
  bucket: '',
  corMenuTop: '#1677ff',
  corMenuBottom: '#001529',
  corLetraTop: '#ffffff',
  corLetraBottom: '#000000',
  logoBase64: null,
};

const ConfigContext = createContext<Configuracoes>(defaultConfig);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const { banco } = useBanco();
  const [config, setConfig] = useState<Configuracoes>(defaultConfig);
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    if (!banco) return;
    api.get('/configuracoes')
      .then(r => {
        definirNomeEmpresaRelatorios(r.data?.nomeEmpresaRelatorios);
        // Reserva pelo banco enquanto o backend ainda não devolve codigoEmpresa
        definirCodigoEmpresa(r.data?.codigoEmpresa ?? (banco.toLowerCase() === 'knorr' ? 3 : null));
        setConfig(cfg => ({ ...cfg, ...r.data }));
      })
      .catch(() => {});
    api.get('/configuracoes/logo')
      .then(r => setConfig(cfg => ({ ...cfg, logoBase64: r.data?.logo ?? logoFallbackPorBanco(banco) })))
      .catch(() => setConfig(cfg => ({ ...cfg, logoBase64: logoFallbackPorBanco(banco) })));
  }, [banco, versao]);

  return (
    <ConfigContext.Provider value={{ ...config, recarregar: () => setVersao(v => v + 1) }}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  return useContext(ConfigContext);
}

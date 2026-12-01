import 'express-async-errors';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { getPool } from './config/database';
import { executarMigracao } from './config/migracao';
import routes from './routes';
import { errorHandler } from './middleware/errorHandler';
import { iniciarFilaWhatsapp } from './services/whatsapp/filaWorker';
import { iniciarRotinaMiniaturas } from './services/miniaturaWorker';

dotenv.config();

// Última linha de defesa: um erro não tratado (ex.: timeout de query) não
// deve derrubar o processo inteiro e tirar a API do ar para todo mundo —
// já aconteceu (RequestError: Timeout de 15s numa listagem grande). Só loga.
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

const app = express();
const PORT = process.env.PORT || 8500;

const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
  .split(',')
  .map(o => o.trim());

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origem não permitida — ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
// Limite default de 100kb estoura ao salvar templates de contrato com
// imagem de cabeçalho/rodapé em base64 no corpo do JSON.
// rawBody: o webhook do WhatsApp confere a assinatura da Meta sobre o corpo bruto
app.use(express.json({ limit: '20mb', verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

app.use('/api', routes);

app.use(errorHandler);

async function start() {
  try {
    await getPool();
    await executarMigracao();
    iniciarFilaWhatsapp();
    iniciarRotinaMiniaturas();
    app.listen(PORT, () => {
      console.log(`API rodando em http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Falha ao conectar no banco de dados:', err);
    process.exit(1);
  }
}

start();

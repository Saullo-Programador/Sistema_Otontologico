# Sistema Odontológico

Sistema local para clínicas odontológicas: atendimento por WhatsApp com IA, agenda, ficha de paciente,
prontuário odontológico, lembretes, lista de espera, recall, relatórios e backup.

Uso na própria máquina da clínica, sem cadastro de usuários. O acesso ao painel é protegido por um PIN local
e o servidor escuta apenas em `127.0.0.1`.

## Requisitos

- Windows 10/11
- Node.js 20 ou superior (apenas para desenvolvimento; o pacote portátil embute o Node)

## Como rodar

```bash
npm install
npm start
```

O `npm start` instala as dependências do Angular (na primeira vez), gera o build do painel e sobe o servidor.
Abra `http://127.0.0.1:3320`. No primeiro acesso o painel pede para criar um PIN de 4 a 6 dígitos.
Depois disso, cada abertura exige o PIN e a sessão expira por inatividade (padrão 30 minutos, configurável).

## Testes

```bash
npm test
```

## Dados e backup

- Banco: `data/db.json` (JSON local, escrita atômica com arquivo temporário + rename).
- Mídia: `data/media/`.
- Backups: `data/backups/db-AAAAMMDD-HHmmss.json`, com rotação de 7 dias.
- O backup automático roda uma vez por dia no horário configurado (padrão 03:00).
- O botão **Backup agora** em Configurações gera uma cópia manual na hora.
- Em Configurações > Backup, o botão **Restaurar** substitui o banco pelo arquivo escolhido.
  Antes da troca, o sistema cria automaticamente um backup de segurança (`pre-restauracao`).
  O PIN atual do painel é preservado, mesmo que o backup seja de antes de uma troca de PIN.

## Segurança

- O servidor escuta apenas em `127.0.0.1`; não há acesso pela rede.
- O painel exige PIN (4 a 6 dígitos, hash scrypt) e a sessão expira por inatividade.
- Cookie de sessão `HttpOnly` + `SameSite=Strict`; o Socket.IO exige a mesma sessão e origem do painel.
- Respostas do painel enviam CSP, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy` e `Permissions-Policy`; as rotas `/api` não entram em cache.
- A restauração só aceita nomes de backup no padrão `db-AAAAMMDD-HHmmss.json` dentro de `data/backups/`.

## Migração

```bash
npm run migrate
```

Cria o schema v1 em um banco novo. Se existir um banco de outro produto, guarda uma cópia
`data/db.legacy-<data>.json` e cria um banco limpo (pedidos/catálogo antigos não são copiados).

## Licença

O módulo de licença é proprietário e **não** faz parte deste repositório. Quando o arquivo `license.js`
e a chave pública estiverem presentes na instalação do cliente, o sistema os utiliza; sem eles, opera em modo aberto.
Nunca versione `license.js`, `license.public.txt` ou chaves privadas.

## Empacotamento Windows

```bash
npm run build:dist
```

Gera o build do painel Angular, `dist/SistemaOdontologico/` e `dist/SistemaOdontologico-Portatil.zip` com
`SistemaOdontologico.exe`, `engine/node.exe`, o painel em `ui/` e as dependências. O cliente só precisa extrair
o ZIP e executar o `.exe`.

## Estrutura

```
server.js                 entrada do servidor
src/bootstrap.js          monta store, auth, backup, Express e Socket.IO
src/store.js              banco JSON com escrita atômica e fila única
src/schema.js             schema v1 e validações
src/auth.js               PIN local e sessões em memória
src/backup.js             backup manual/diário, rotação e restauração
src/http/                 rotas, sessão e cabeçalhos de segurança
frontend/                 painel Angular (build gerado em frontend/dist)
launcher/Program.cs       launcher C# (bandeja do Windows)
tests/                    node --test
```

## Fases

- F1: fundação (store, servidor, painel, PIN, backup, launcher) — concluída.
- F2: WhatsApp e atendimento automático — concluída.
- F3: pacientes e agenda — concluída.
- F4: prontuário e odontograma — concluída.
- F5: lembretes, lista de espera e recall — concluída.
- F6: relatórios e indicadores — concluída.
- F7: segurança, restauração e pacote final — concluída.

# chatbot
Chatbot de atendimento ao público

`index.html` e `metrics.js` compõem o frontend publicado no GitHub Pages. O backend do projeto Apps Script está versionado em `apps-script/Code.gs` e `apps-script/Metrics.gs`; atualizar esses arquivos no GitHub não atualiza automaticamente a implantação do Apps Script.

As propriedades existentes `SUPABASE_URL`, `SUPABASE_KEY`, a opcional `SUPABASE_SERVICE_KEY` (chave de servidor usada apenas pela coleta de métricas), `GEMINI_API_KEY` e `FRONTEND_SECRET` permanecem no Apps Script. O segredo presente no frontend é público e não deve ser considerado autenticação de usuário.

Veja [coleta de indicadores e implantação](docs/atendimento-metricas.md). Os testes locais podem ser executados com `node --test metrics.test.cjs`.

## v2 (em preparação)

Cópia do chatbot v1 sem histórico Git, base da v2: sem Tecnofit, com matrícula, contrato, primeira cobrança proporcional e acesso ao Huddle no próprio fluxo. Plano completo em `management_panel_v2/docs/MATRICULA_V2_E_PWA.md`. Nenhuma alteração de fluxo foi feita ainda aqui.

### Matrícula v2 (frontend)

`matricula.js` reaproveita o assistente de etapas do `index.html` e acrescenta: plano e dias, data de início (com a conta do proporcional sempre visível), dados do responsável (menores), e-mail Google e forma de pagamento, contrato e revisão. O envio vai para a função `enroll` do Huddle (valor e datas calculados no servidor); depois mostra as boas-vindas, o Pix e o botão para a área do atleta, que aparece quando o pagamento é confirmado. Quem fecha o chat antes de pagar volta pelo botão "Falta pagar a primeira mensalidade". Testes: `node --test matricula.test.cjs`.

Não faz parte desta versão (ainda): o Apps Script não participa da matrícula v2; `processarCadastro` e a passagem para o Tecnofit continuam no código só como legado.

### Agendamento por posição aberta

Equipes competitivas (marcadas no Huddle) só agendam para posição aberta pelo técnico; o assistente pergunta a posição e a avaliação é só para ela. Ver `posicao-aberta.test.cjs` e `management_panel_v2/docs/MATRICULA_V2_E_PWA.md`. Depois de atualizar `Code.gs` e `BookingConsent.gs` no repositório, é preciso colar o código no projeto Apps Script e criar uma nova implantação.

### Família com mais de um atleta

Exceção, não regra: um WhatsApp pode agendar mais de um atleta, um de cada vez. O prompt só ganha um bloco curto quando a família diz que são dois ou mais (detecção no servidor, sem custo de modelo); depois de cada agendamento o servidor convida para o próximo, com os dados do responsável reaproveitados. Quem já tem agendamento e pede outro atleta recebe a tag `[OUTRO_ATLETA]`. Com dois ou mais atletas, a volta ao chatbot abre a tela "Seus atletas" (`familia.js`), um cartão por atleta, e cada um abre a contagem regressiva, a jornada ou a matrícula dele. "Cadastrado" passou a ser por agendamento (ficha ligada ou mesmo telefone e mesmo nome), para o irmão de um atleta matriculado conseguir se matricular. Testes: `node --test familia.test.cjs`.

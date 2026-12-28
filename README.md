# Audio Radar BR (100% Gratuito na Nuvem)

Aplicação **serverless** hospedada em **GitHub Pages** com execução diária e manual via **GitHub Actions**, inteligência **Google Gemini** e alertas no **WhatsApp** via **CallMeBot** — sem precisar deixar nada rodando ou instalado no seu computador.

- **Painel Web (White Mode):** `https://fbrenomoura.github.io/audio-radar-br/`
- **Repositório:** `https://github.com/fbrenomoura/audio-radar-br`

## Como ativar em 3 passos (2 minutos)
1. Abra `https://fbrenomoura.github.io/audio-radar-br/` e vá em **Configurações & Contas > Conectar GitHub**.
   - Crie um *Fine-grained Personal Access Token* no GitHub (`github.com/settings/tokens?type=beta`) restrito ao repositório `audio-radar-br` com permissões **Read & Write** em: *Actions*, *Contents*, *Secrets* e *Workflows*.
   - Cole o token no painel e clique em **Conectar GitHub & Ativar Robô Diário**.
2. Na aba **Google Gemini & Regras**, salve sua `GEMINI_API_KEY` (criptografada diretamente nos *GitHub Actions Secrets*).
3. Na aba **WhatsApp (CallMeBot)**, informe seu número com DDI (ex.: `+5511999999999`) e a `API Key` gratuita recebida do bot CallMeBot, salve e clique em **Enviar Mensagem de Teste no WhatsApp**.

## Segurança e Conformidade
- Nenhum segredo, API key, telefone ou cookie é salvo em `state/*.json`. Tudo vai criptografado (NaCl SealedBox) para o cofre de **GitHub Actions Secrets**.
- Os coletores **nunca** tentam burlar CAPTCHAs ou bloqueios anti-bot: quando um site exige login ou verificação humana, a fonte pausa e registra o aviso no painel para você atualizar os cookies via *Cookie-Editor* se desejar.
- **Zero anúncios mockados:** o painel inicia vazio até a primeira varredura real.

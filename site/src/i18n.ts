import { useEffect, useLayoutEffect, useState } from "react";

// Marks understood by <Rich>: `code`, **bold**, *your turn* (amber).
const en = {
  // What a search shows: it says what Orpheus is, in the words people search for.
  title: "Orpheus: run Claude Code and Codex side by side",
  description: "Free, open-source desktop app to run AI coding agents in parallel, each in its own git worktree, and see which one needs you. For Linux, macOS and Windows.",
  nav: { menu: "Menu", board: "Board", review: "Review", teams: "Teams", faq: "FAQ", guide: "Guide", install: "Download", lang: "Language" },
  hero: {
    alt: "Greek gods in dithered dots around a marble lyre, its middle string lit amber. Filo, a small bird, sings on top of it, under the logos of Claude Code, Codex, OpenCode and Antigravity",
    line1: "Let your agents play.",
    line2: "Step in when it's *your turn.*",
    text: "Orpheus is a desktop workspace for AI coding agents. Run Claude Code, Codex, OpenCode and Antigravity side by side, each on its own branch, and see at a glance which one is waiting for you.",
    download: "Download",
    downloadFor: "Download for",
    alsoFor: "Also for",
    and: "and",
    send: "Copy the link for your computer",
    copied: "Link copied",
    mobileNote: "Orpheus runs on Linux, macOS and Windows computers.",
    github: "View on GitHub",
    soundOff: "Play the strings with sound",
    soundOn: "Turn sound off",
    meta: "Free and open source, still at an early stage.",
  },
  board: {
    mascot: "Filo, the Orpheus mascot",
    says: {
      ask: "I'm Filo. Claude is waiting for your answer: click **Allow** or **Deny**.",
      run: "It is running the command now.",
      done: "Finished. The card moved to Done by itself.",
      deny: "Denied. Claude stops and waits for another instruction.",
    },
    name: "Board",
    summary: (waiting: number) => `4 agents · ${waiting} waiting for you`,
    restart: "Restart demo",
    note: "Interactive demo with made-up tasks",
    allow: "Allow",
    deny: "Deny",
    columns: { turn: "Your turn", work: "Working", done: "Done", idle: "Idle" },
    claude: {
      title: "Add full-text search to the recipe list",
      ask: "Wants to run a command",
      run: "Installing minisearch…",
      done: "Search works. 12 tests pass.",
      deny: "Waiting for another way to do it.",
    },
    codex: { title: "Cache the forecast for ten minutes", note: "Running cargo test" },
    opencode: { title: "Fix the print layout", note: "Ready for review." },
    antigravity: { title: "Document the command line flags", note: "Waiting for the next instruction." },
  },
  steps: {
    title: "From prompt to merge",
    items: [
      ["Write the task", "Write a prompt or start from a GitHub issue. Pick the agent, model, effort and base branch."],
      ["The agent gets its own worktree", "The task runs on its own branch, in a git worktree prepared by your project's `.orpheus.toml`. You can also run it in the project folder."],
      ["Answer when it asks", "Permission requests and questions show up on the card. *Alt N* opens the queue, longest wait first."],
      ["Review and merge", "Comment on the diff, open the pull request, then approve and merge."],
    ],
  },
  review: {
    title: "Review the diff beside the agent",
    text: [
      "Comment on the lines you want changed. The agent gets all the comments as one instruction.",
      "Failing CI checks and review comments from the pull request can go back to it the same way. When it's ready, open the pull request, approve and merge from the same screen.",
    ],
    alt: "An Orpheus task: a comment on a line of the diff goes back to the agent, which fixes it. Then the task is approved and merged",
    demo: {
      first: "The page now prints on one sheet, without the navigation bar.",
      comment: "Hide the action buttons too.",
      fixed: "The action buttons are hidden on paper too.",
      note: "Demo with a made-up task. It plays as you scroll.",
    },
  },
  teams: {
    title: "Split a task between agents",
    text: "A coordinator hands out the parts of a task to other agents, stops, and picks it up again when they report back.",
    notes: [
      ["Races.", "Give the same task to 2 to 4 agents, each on its own `race/` branch, and keep the result you like best."],
      ["Bots.", "Create agents with their own instructions and memory. They can ask each other questions and hand off work."],
    ],
    coordinator: ["coordinator", "splits the task, ends its turn"],
    workers: [
      ["worker, api", "own branch or shared folder"],
      ["worker, tests", "reports once when done"],
      ["worker, docs", "if stuck, wakes the coordinator"],
    ],
  },
  features: {
    title: "Also in Orpheus",
    items: [
      ["Background agents", "Agents keep running after you close the window. Finished conversations can be resumed."],
      ["Automations", "Run a prompt every hour, day or week, or on a cron schedule. An optional command decides if it should run."],
      ["Checks", "Set your test command and it runs after each turn with changes. A failure goes back to the agent, up to 3 times."],
      ["Auto-fix CI", "New failed checks and collaborator comments go back to the agent, for up to 3 rounds."],
      ["Chat or terminal", "Read a Claude Code, OpenCode or Antigravity task as a conversation or as its terminal. It is the same session."],
      ["Other terminals", "Claude Code sessions you started outside Orpheus show up in the sidebar. Read them or continue them here."],
      ["Spend", "Estimated spend per task, bot and project, plus your Claude and Codex plan limits."],
      ["Token saving", "A mode with a cheaper model and effort, shorter answers and fewer messages between bots."],
      ["Agent settings", "Hooks are passed in when an agent starts. Your agent's own configuration files are not changed."],
    ],
  },
  install: {
    title: "Download",
    text: "No account. You only need git and one agent already installed: Claude Code, Codex, OpenCode or Antigravity.",
    yours: "your system",
    systems: {
      linux: "64-bit. Make the AppImage executable and run it, or install the package of your distribution.",
      mac: "Not signed by Apple yet: the first time, allow it in **System Settings → Privacy & Security → Open Anyway**.",
      windows: "64-bit, with Git for Windows installed. Not signed yet: if SmartScreen blocks it, choose **More info → Run anyway**.",
    },
    latest: "Latest version:",
    updates: "New versions download in the background and install when you restart. Running agents are not stopped.",
    guide: "Read the user guide",
  },
  faq: {
    title: "Questions",
    items: [
      ["Is Orpheus free?", "Yes. It is open source under the MIT license."],
      ["Which agents are supported?", "Claude Code, Codex, OpenCode and Antigravity, plus a plain terminal."],
      ["Does it run on macOS or Windows?", "Yes, on Linux, macOS and Windows. On Windows you need Git for Windows installed."],
      ["How do I update?", "You don't have to. Orpheus downloads new versions and installs them when you restart it. A .deb or .rpm install asks for your password."],
      ["What happens when I close the window?", "Agents run in a background daemon and keep working. They do not survive a reboot, but their conversations can be resumed."],
      ["Is there a mobile app?", "Not yet. It is on the roadmap."],
    ],
  },
  myth: {
    title: "Why it's called Orpheus",
    text: "In the Greek myth, animals, trees and even stones gathered around Orpheus to hear him. Here the agents play, and they stop when it's *your turn.*",
  },
  guide: {
    pages: "Pages of the guide",
    intro: "How to install Orpheus, start agents, answer them, review what they did and merge it.",
    features: "What Orpheus has",
    more: "More of the guide",
    previous: "Previous",
    next: "Next",
    edit: "Edit this page on GitHub",
  },
  footer: {
    mascot: "Filo asleep",
    product: "Product",
    resources: "Resources",
    project: "Project",
    legal: "Legal",
    guide: "User guide",
    news: "What's new",
    report: "Report a bug",
    contribute: "Contribute",
    license: "MIT License",
    brands: "Agent brands belong to their owners.",
  },
};

export type Copy = typeof en;

// The app's interface is in English, so button names stay as they appear there.
const pt: Copy = {
  title: "Orpheus: rode Claude Code e Codex lado a lado",
  description: "App gratuito e de código aberto para rodar agentes de IA em paralelo, cada um na sua worktree do git, e ver qual precisa de você. Para Linux, macOS e Windows.",
  nav: { menu: "Menu", board: "Quadro", review: "Revisão", teams: "Equipes", faq: "FAQ", guide: "Guia", install: "Baixar", lang: "Idioma" },
  hero: {
    alt: "Deuses gregos em pontos, em volta de uma lira de mármore com a corda do meio acesa em âmbar. Filo, um passarinho, canta em cima dela, sob os logos do Claude Code, Codex, OpenCode e Antigravity",
    line1: "Deixe os agentes tocarem.",
    line2: "Entre em cena quando for a *sua vez.*",
    text: "O Orpheus é um ambiente de trabalho para agentes de IA que programam. Rode Claude Code, Codex, OpenCode e Antigravity lado a lado, cada um no seu branch, e veja num relance qual deles espera por você.",
    download: "Baixar",
    downloadFor: "Baixar para",
    alsoFor: "Também para",
    and: "e",
    send: "Copiar o link para o computador",
    copied: "Link copiado",
    mobileNote: "O Orpheus roda em computadores com Linux, macOS e Windows.",
    github: "Ver no GitHub",
    soundOff: "Tocar as cordas com som",
    soundOn: "Desligar o som",
    meta: "Gratuito e de código aberto, ainda em estágio inicial.",
  },
  board: {
    mascot: "Filo, o mascote do Orpheus",
    says: {
      ask: "Eu sou o Filo. O Claude espera a sua resposta: clique em **Allow** ou **Deny**.",
      run: "Ele está rodando o comando.",
      done: "Terminou. O cartão foi sozinho para Pronto.",
      deny: "Negado. O Claude para e espera outra instrução.",
    },
    name: "Quadro",
    summary: (waiting) => `4 agentes · ${waiting} esperando por você`,
    restart: "Reiniciar demo",
    note: "Demonstração interativa com tarefas fictícias",
    allow: "Allow",
    deny: "Deny",
    columns: { turn: "Sua vez", work: "Trabalhando", done: "Pronto", idle: "Parado" },
    claude: {
      title: "Adicionar busca por texto à lista de receitas",
      ask: "Quer rodar um comando",
      run: "Instalando o minisearch…",
      done: "A busca funciona. 12 testes passam.",
      deny: "Esperando outro jeito de fazer.",
    },
    codex: { title: "Guardar a previsão em cache por dez minutos", note: "Rodando cargo test" },
    opencode: { title: "Corrigir o layout de impressão", note: "Pronto para revisão." },
    antigravity: { title: "Documentar as opções da linha de comando", note: "Esperando a próxima instrução." },
  },
  steps: {
    title: "Do prompt ao merge",
    items: [
      ["Escreva a tarefa", "Escreva um prompt ou comece de uma issue do GitHub. Escolha o agente, o modelo, o esforço e o branch base."],
      ["O agente ganha uma worktree", "A tarefa roda no seu próprio branch, numa worktree do git preparada pelo `.orpheus.toml` do projeto. Também dá para rodar na pasta do projeto."],
      ["Responda quando ele perguntar", "Pedidos de permissão e perguntas aparecem no cartão. *Alt N* abre a fila, com quem espera há mais tempo na frente."],
      ["Revise e faça o merge", "Comente no diff, abra o pull request, depois aprove e faça o merge."],
    ],
  },
  review: {
    title: "Revise o diff ao lado do agente",
    text: [
      "Comente nas linhas que quer mudar. O agente recebe todos os comentários como uma instrução só.",
      "Os checks de CI que falharam e os comentários do pull request podem voltar para ele do mesmo jeito. Quando estiver pronto, abra o pull request, aprove e faça o merge na mesma tela.",
    ],
    alt: "Uma tarefa no Orpheus: um comentário numa linha do diff volta para o agente, que corrige. Depois a tarefa é aprovada e entra na main",
    demo: {
      first: "Agora a página cabe em uma folha, sem a barra de navegação.",
      comment: "Esconda os botões de ação também.",
      fixed: "Os botões de ação também não saem mais no papel.",
      note: "Demonstração com uma tarefa fictícia. Ela avança conforme você rola.",
    },
  },
  teams: {
    title: "Divida uma tarefa entre agentes",
    text: "Um coordenador distribui as partes da tarefa para outros agentes, para, e retoma quando eles avisam que terminaram.",
    notes: [
      ["Corridas.", "Dê a mesma tarefa a 2 a 4 agentes, cada um no seu branch `race/`, e fique com o melhor resultado."],
      ["Bots.", "Crie agentes com instruções e memória próprias. Eles podem fazer perguntas uns aos outros e passar trabalho adiante."],
    ],
    coordinator: ["coordenador", "divide a tarefa e encerra o turno"],
    workers: [
      ["worker, api", "branch próprio ou pasta compartilhada"],
      ["worker, testes", "avisa uma vez quando termina"],
      ["worker, docs", "se travar, acorda o coordenador"],
    ],
  },
  features: {
    title: "Também no Orpheus",
    items: [
      ["Agentes em segundo plano", "Os agentes continuam rodando depois que você fecha a janela. Conversas encerradas podem ser retomadas."],
      ["Automações", "Rode um prompt a cada hora, dia ou semana, ou com cron. Um comando opcional decide se ele deve rodar."],
      ["Testes", "Defina o comando de testes e ele roda após cada turno com mudanças. Se falhar, volta para o agente, até 3 vezes."],
      ["Auto-fix CI", "Checks que falharam e comentários de colaboradores voltam para o agente, por até 3 rodadas."],
      ["Chat ou terminal", "Leia uma tarefa do Claude Code, OpenCode ou Antigravity como conversa ou como terminal. É a mesma sessão."],
      ["Outros terminais", "As sessões do Claude Code que você abriu fora do Orpheus aparecem na barra lateral. Leia ou continue por aqui."],
      ["Gastos", "Gasto estimado por tarefa, bot e projeto, mais os limites do seu plano do Claude e do Codex."],
      ["Economia de tokens", "Um modo com modelo e esforço mais baratos, respostas curtas e menos mensagens entre bots."],
      ["Configuração do agente", "Os hooks são passados quando o agente inicia. Os arquivos de configuração dele não são alterados."],
    ],
  },
  install: {
    title: "Baixar",
    text: "Sem conta. Você só precisa do git e de um agente já instalado: Claude Code, Codex, OpenCode ou Antigravity.",
    yours: "seu sistema",
    systems: {
      linux: "64 bits. Dê permissão de execução ao AppImage e rode, ou instale o pacote da sua distribuição.",
      mac: "Ainda sem assinatura da Apple: na primeira vez, libere em **Ajustes do Sistema → Privacidade e Segurança → Abrir Mesmo Assim**.",
      windows: "64 bits, com o Git for Windows instalado. Ainda sem assinatura: se o SmartScreen bloquear, escolha **Mais informações → Executar assim mesmo**.",
    },
    latest: "Versão mais recente:",
    updates: "Versões novas são baixadas em segundo plano e instaladas quando você reinicia. Os agentes em execução não são parados.",
    guide: "Ler o guia do usuário",
  },
  faq: {
    title: "Perguntas",
    items: [
      ["O Orpheus é gratuito?", "Sim. É código aberto, sob a licença MIT."],
      ["Quais agentes são suportados?", "Claude Code, Codex, OpenCode e Antigravity, além de um terminal comum."],
      ["Roda no macOS ou no Windows?", "Sim, no Linux, no macOS e no Windows. No Windows você precisa do Git for Windows instalado."],
      ["Como atualizo?", "Não precisa. O Orpheus baixa as versões novas e as instala quando você reinicia. Instalado por .deb ou .rpm, ele pede a sua senha."],
      ["O que acontece quando fecho a janela?", "Os agentes rodam num daemon em segundo plano e continuam trabalhando. Eles não sobrevivem a uma reinicialização do computador, mas as conversas podem ser retomadas."],
      ["Existe app para celular?", "Ainda não. Está no roadmap."],
    ],
  },
  myth: {
    title: "Por que se chama Orpheus",
    text: "No mito grego, animais, árvores e até pedras se juntavam em volta de Orfeu para ouvi-lo. Aqui quem toca são os agentes, e eles param quando é a *sua vez.*",
  },
  guide: {
    pages: "Páginas do guia",
    intro: "Como instalar o Orpheus, iniciar agentes, responder a eles, revisar o que fizeram e fazer o merge. Os nomes de botões e telas aparecem como estão na versão em inglês do app.",
    features: "O que o Orpheus tem",
    more: "Mais do guia",
    previous: "Anterior",
    next: "Próxima",
    edit: "Editar esta página no GitHub",
  },
  footer: {
    mascot: "Filo dormindo",
    product: "Produto",
    resources: "Recursos",
    project: "Projeto",
    legal: "Legal",
    guide: "Guia do usuário",
    news: "Novidades",
    report: "Reportar um problema",
    contribute: "Contribuir",
    license: "Licença MIT",
    brands: "As marcas dos agentes pertencem aos seus donos.",
  },
};

export type Lang = "en" | "pt";

export const copies: Record<Lang, Copy> = { en, pt };
export const tags: Record<Lang, string> = { en: "en", pt: "pt-BR" };
/** Each language has its own prerendered page, so search engines can list both. */
export const paths: Record<Lang, string> = { en: "/", pt: "/pt/" };
const KEY = "orpheus-lang";

const pageLang = (): Lang => (location.pathname.startsWith(paths.pt.slice(0, -1)) ? "pt" : "en");

function visitorLang(): Lang {
  if (pageLang() === "pt") return "pt";
  const saved = localStorage.getItem(KEY);
  if (saved === "en" || saved === "pt") return saved;
  return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
}

export function useLang(initial?: Lang) {
  // First the language of the prerendered page, which React takes over as it is.
  const [lang, setLang] = useState<Lang>(() => initial ?? pageLang());
  useLayoutEffect(() => setLang(visitorLang()), []);
  useEffect(() => {
    document.documentElement.lang = tags[lang];
    document.title = copies[lang].title;
  }, [lang]);
  // Only a choice made here is saved and moves the address, not the visit to a page.
  const choose = (next: Lang) => {
    localStorage.setItem(KEY, next);
    history.replaceState(null, "", paths[next] + location.hash);
    setLang(next);
  };
  return { lang, setLang: choose, t: copies[lang] };
}

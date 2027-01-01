import { type Lang, paths } from "../i18n";

export interface GuidePage {
  slug: Record<Lang, string>;
  /** In the list of pages. */
  name: Record<Lang, string>;
  title: Record<Lang, string>;
  description: Record<Lang, string>;
  /** The headings of docs/guide.md on this page, in order. A "##" brings the "###" under it that no page names. */
  sections: string[];
}

export const GUIDE_INDEX: GuidePage = {
  slug: { en: "", pt: "" },
  name: { en: "Overview", pt: "Visão geral" },
  title: { en: "Orpheus user guide", pt: "Guia do usuário do Orpheus" },
  description: {
    en: "How to install Orpheus, run Claude Code, Codex and other coding agents side by side, answer them, review their changes and merge.",
    pt: "Como instalar o Orpheus, rodar Claude Code, Codex e outros agentes lado a lado, responder a eles, revisar as mudanças e fazer o merge.",
  },
  sections: ["Features"],
};

export const GUIDE_PAGES: GuidePage[] = [
  {
    slug: { en: "installation", pt: "instalacao" },
    name: { en: "Installation", pt: "Instalação" },
    title: { en: "Install Orpheus", pt: "Instalar o Orpheus" },
    description: {
      en: "Install Orpheus on Linux, macOS or Windows, start your first agent and keep the app up to date.",
      pt: "Instale o Orpheus no Linux, macOS ou Windows, inicie o seu primeiro agente e mantenha o app atualizado.",
    },
    sections: ["Installation"],
  },
  {
    slug: { en: "tasks", pt: "tarefas" },
    name: { en: "Tasks and the board", pt: "Tarefas e o quadro" },
    title: { en: "Tasks and the board", pt: "Tarefas e o quadro" },
    description: {
      en: "Start a coding agent from a prompt or a GitHub issue, in its own git worktree, and answer its permission requests from the kanban board.",
      pt: "Inicie um agente a partir de um prompt ou de uma issue do GitHub, na sua própria worktree do git, e responda aos pedidos de permissão pelo quadro.",
    },
    sections: ["New tasks", "States and questions", "The board, the sidebar and search"],
  },
  {
    slug: { en: "agent-screen", pt: "tela-do-agente" },
    name: { en: "The agent screen", pt: "A tela do agente" },
    title: { en: "The agent screen, chats and terminals", pt: "A tela do agente, chats e terminais" },
    description: {
      en: "Read a Claude Code session as a chat or as its terminal, continue sessions opened outside Orpheus and open terminals in a project.",
      pt: "Leia uma sessão do Claude Code como chat ou no terminal, continue sessões abertas fora do Orpheus e abra terminais num projeto.",
    },
    sections: ["The agent screen", "The browser", "Sessions opened outside Orpheus", "Project terminals"],
  },
  {
    slug: { en: "review", pt: "revisao" },
    name: { en: "Review and merge", pt: "Revisão e merge" },
    title: { en: "Review, pull requests and merging", pt: "Revisão, pull requests e merge" },
    description: {
      en: "Comment on an agent's diff, send failed checks and review comments back to it, let Auto-fix CI handle new failures, then merge.",
      pt: "Comente no diff de um agente, devolva a ele checks que falharam e comentários de revisão, deixe o Auto-fix CI cuidar das falhas novas e faça o merge.",
    },
    sections: ["Review, pull requests and merging"],
  },
  {
    slug: { en: "teams", pt: "equipes" },
    name: { en: "Teams and bots", pt: "Equipes e bots" },
    title: { en: "Agent teams, races and bots", pt: "Equipes de agentes, disputas e bots" },
    description: {
      en: "Let a coordinator split a task between worker agents, race 2 to 4 agents on the same task, and create bots that message each other.",
      pt: "Deixe um coordenador dividir a tarefa entre agentes, ponha de 2 a 4 agentes para disputar a mesma tarefa e crie bots que trocam mensagens.",
    },
    sections: ["Coordinators and races", "The Orchestration screen", "Bots and messaging"],
  },
  {
    slug: { en: "project-setup", pt: "projeto" },
    name: { en: "Project setup", pt: "Preparar o projeto" },
    title: { en: "Project setup, checks and automations", pt: "Preparar o projeto, testes e automações" },
    description: {
      en: "Prepare each git worktree with .orpheus.toml, run your tests after every turn of an agent and schedule prompts.",
      pt: "Prepare cada worktree do git com o .orpheus.toml, rode os testes ao fim de cada turno do agente e agende prompts.",
    },
    sections: ["Project setup: `.orpheus.toml`", "Automations"],
  },
  {
    slug: { en: "anywhere", pt: "de-qualquer-lugar" },
    name: { en: "Phone and machines", pt: "Celular e máquinas" },
    title: { en: "Phone, guests and other machines", pt: "Celular, convidados e outras máquinas" },
    description: {
      en: "Follow and start coding agents from your phone, share one task with a link, and work on other machines or move tasks between them.",
      pt: "Acompanhe e inicie agentes pelo celular, compartilhe uma tarefa com um link e trabalhe em outras máquinas ou mova tarefas entre elas.",
    },
    sections: ["Phone and guests", "Orpheus Reach"],
  },
  {
    slug: { en: "spend", pt: "gastos" },
    name: { en: "Spend and limits", pt: "Gasto e limites" },
    title: { en: "Spend, plan limits and saving tokens", pt: "Gasto, limites do plano e economia de tokens" },
    description: {
      en: "See what each agent spends, how much of your Claude and Codex plan limits is left, and how to use fewer tokens.",
      pt: "Veja quanto cada agente gasta, quanto resta dos limites do seu plano do Claude e do Codex e como usar menos tokens.",
    },
    sections: ["Spend and limits"],
  },
  {
    slug: { en: "keyboard-shortcuts", pt: "atalhos" },
    name: { en: "Keyboard shortcuts", pt: "Atalhos de teclado" },
    title: { en: "Keyboard shortcuts", pt: "Atalhos de teclado" },
    description: {
      en: "The keyboard shortcuts of Orpheus: new task, search, the next agent waiting for you, allow or deny, and moving through a diff.",
      pt: "Os atalhos de teclado do Orpheus: nova tarefa, busca, próximo agente que espera por você, permitir ou negar e navegar pelo diff.",
    },
    sections: ["Keyboard shortcuts"],
  },
  {
    slug: { en: "data", pt: "dados" },
    name: { en: "Accounts and data", pt: "Contas e dados" },
    title: { en: "Accounts, and where Orpheus keeps your data", pt: "Contas, e onde o Orpheus guarda os seus dados" },
    description: {
      en: "The folders of the worktrees, bots, database and settings of Orpheus, and the background daemon that keeps agents running.",
      pt: "As pastas das worktrees, dos bots, do banco de dados e das configurações do Orpheus, e o daemon que mantém os agentes rodando.",
    },
    sections: ["Providers, accounts and backups", "Where things are kept", "Worktree cleanup", "Background daemon"],
  },
  {
    slug: { en: "troubleshooting", pt: "problemas" },
    name: { en: "Troubleshooting", pt: "Solução de problemas" },
    title: { en: "Troubleshooting and limitations", pt: "Solução de problemas e limitações" },
    description: {
      en: "What to do when Orpheus does not start, the tray icon is missing or Codex cards don't change state, and what it can't do yet.",
      pt: "O que fazer quando o Orpheus não abre, falta o ícone na bandeja ou os cartões do Codex não mudam de estado, e o que ele ainda não faz.",
    },
    sections: ["Troubleshooting", "Limitations"],
  },
];

const ROOT: Record<Lang, string> = { en: `${paths.en}guide/`, pt: `${paths.pt}guia/` };

export const guidePath = (lang: Lang, page: GuidePage = GUIDE_INDEX) => ROOT[lang] + (page.slug[lang] && `${page.slug[lang]}/`);

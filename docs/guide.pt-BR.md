# Guia do usuário do Orpheus

[English](guide.md) · **Português** · [Voltar ao README](../README.pt-BR.md)

O app está em inglês e em português. Aqui, os nomes de botões e telas aparecem como estão na versão em inglês.

## Recursos

- **Quadro:** Cartões em Your turn (sua vez), Working (trabalhando), Done (pronto) e Idle (parado). Um coordenador e seus workers dividem um cartão, assim como os agentes de uma disputa.
- **Sua vez:** Uma fila com tudo que espera por você: primeiro os agentes que perguntam algo, o que espera há mais tempo na frente, depois as mudanças prontas para revisar. Responda, comente ou faça o merge e ela passa ao próximo item; pular não marca nada como visto.
- **Orquestração:** Um canvas com cada agente principal ligado aos que ele iniciou, e o chat deles ao lado.
- **Agentes:** Claude Code, Codex, OpenCode, Antigravity e um terminal comum, cada um na pasta do projeto ou numa worktree do git própria.
- **Terminais de projeto:** Shells na raiz de um projeto, separados das tarefas dele.
- **Revisão:** Um diff com comentários por linha, pull requests, checks e comentários de revisão, e merge.
- **Bots:** Agentes que você define, com instruções e memória próprias, que trocam mensagens.
- **Equipes:** Coordenadores com workers, e disputas entre 2 a 4 agentes.
- **Automações:** Prompts que rodam num horário marcado.
- **Navegador:** Prévias locais e qualquer outro site, com logins salvos e gravação de vídeo.
- **De qualquer lugar:** O seu celular, convidados com um link e outras máquinas.
- **Gasto:** Gasto estimado, limites do plano e um modo que economiza tokens.

![Uma tarefa concluída, com o terminal do agente ao lado do diff, com dados fictícios](images/review.png)

## Instalação

Baixe o pacote do seu sistema no [último release](https://github.com/morfhq/orpheus/releases/latest); veja [qual arquivo pegar](../README.pt-BR.md#instalação). Você também pode [compilar o Orpheus do código](../README.pt-BR.md#compilar-do-código).

### Primeira abertura

1. **Add a project:** escolha uma pasta com um repositório git.
2. **Create a task:** descreva o que você quer, e o agente começa num branch separado.
3. **Answer when it lights up:** quando um agente precisa de você, a corda da lira fica âmbar.

O Codex pede que você revise os hooks que ainda não viu: escolha confiar neles na primeira vez, ou os estados e as perguntas dele não chegam ao cartão.

Não há bots prontos: crie os seus na tela Bots.

### Atualizações

Instalado a partir de um release, o Orpheus procura uma versão nova quando abre e a cada 6 horas, baixa em segundo plano e mostra “Restart to update” na barra lateral. Nada reinicia até você clicar. Instalado por `.deb` ou `.rpm`, ele pede a sua senha. Uma build do código não se atualiza sozinha: atualize o repositório e compile de novo.

A atualização não para os agentes nem os terminais de projeto. Se ainda houver algum rodando na versão anterior, o Orpheus avisa: quando terminarem, use “Quit and stop agents” na bandeja e abra o app de novo.

## Uso

### Novas tarefas

- Escolha o provedor, o modelo, o esforço, o modo de execução e a branch base abaixo do prompt. O Orpheus nunca inicia um modelo que você não escolheu: a primeira tarefa de um projeto pede um, e as próximas lembram dele. Se você tiver perfis configurados, escolha a conta aqui. Os workers que usam o mesmo provedor herdam essa conta.
- Por padrão, uma worktree parte da branch principal do repositório. Você pode digitar o nome da nova branch. O Orpheus usa palavras-chave locais em disputas, perfis de conta e provedores com configurações personalizadas. Para a conta padrão do Claude ou do Codex sem personalizações, pode usar a CLI do provedor para sugerir o nome.
- Cada projeto lembra o último agente ou bot, modelo, esforço, modo e a escolha de worktree. “Criar e continuar” (`Ctrl Shift Enter`, `Cmd` no macOS) cria a tarefa e deixa o diálogo aberto para a próxima.
- “Modelos” insere no cursor um texto que você salvou, e salva o que você escreveu como modelo, para aquele projeto ou para todos. Renomeie, edite e exclua em Settings.
- As listas de modelos, na tarefa nova e em Settings, vêm da CLI instalada (`codex debug models`, e um pedido `list_models` ao Claude Code, que não gasta um turno da API), com uma lista embutida para quando não dá para perguntar. O Antigravity lista cada modelo uma vez por nível de esforço (`agy models`); o Orpheus mostra o modelo uma vez, com os níveis em **Raciocínio**. Dá para digitar um nome quando a busca não encontra nada.
- **Sem projeto** inicia um chat em uma pasta só dele. O menu de clique direito pode transformar essa pasta em projeto.
- Um projeto pode ter vários repositórios: uma pasta que os contém (até dois níveis abaixo), ou outros adicionados em **Configurações → Worktrees** com o projeto selecionado. A tarefa dá a cada um uma worktree no mesmo branch, e os diálogos de diff, controle de versão, merge e pull request perguntam de qual você fala. Até 8 entram por padrão; desligue os que a tarefa não precisa.
- "From an issue" preenche o prompt com uma issue aberta do projeto (pelo `gh`), nomeia o branch `issue-<n>-<título>` e faz o pull request fechá-la. Conecte o Linear ou o Jira em **Configurações → Contas** para escolher também das issues deles; essas nomeiam o branch pela issue (`eng-12-<título>`). Os tokens ficam no cofre de credenciais do sistema e nunca são dados a um agente.
- Arquivos soltos no prompt de uma tarefa nova ou no terminal de um agente viram caminhos escritos ali; uma imagem colada é salva antes em `attachments/`, na pasta de dados. No terminal de um agente, `Ctrl V` cola; um terminal comum deixa essa tecla para o programa que roda nele, então cole com `Ctrl Shift V`. O Claude pode pedir permissão antes de ler um arquivo fora da pasta da tarefa.

### Estados e perguntas

- Os estados dos agentes vêm dos hooks do próprio agente, passados por `--settings` (Claude) ou `-c` (Codex), então a sua configuração de usuário nunca é alterada.
- Os pedidos de permissão e as perguntas do Claude podem ser respondidos no cartão ou na tela do agente, e o diálogo do terminal continua funcionando. Na tela do agente, “Deny with a note…” e “Answer with a note…” devolvem um texto seu.
- Quando o Claude apresenta um plano, ele aparece como texto na tela do agente, no chat e na fila: **Aprovar**, **Pedir mudanças** (dizendo o que mudar; uma mensagem no chat faz o mesmo) ou **Responder no terminal** para as outras opções dele. O cartão só oferece Aprovar quando o plano inteiro cabe. Um plano aprovado no Orpheus continua com aprovação manual das edições (modo de permissão `default`), qualquer que fosse o modo da tarefa antes de planejar.
- Os pedidos de permissão do Codex também podem ser respondidos ali. O Codex só mostra o diálogo dele depois de "Answer in terminal". Terminais comuns só são respondidos no terminal.
- Uma conversa encerrada pode ser retomada pelo cartão.

### O quadro, a barra lateral e a busca

- Os cartões em Working e Idle são curtos: título, última atividade e uma linha com o agente, o projeto e o tempo. Uma pergunta, um limite do plano, um setup que falhou, um contexto cheio, Resume ou um worker que precisa de você sempre aparecem. "Comfortable", no topo do quadro, mostra todos os cartões inteiros.
- Idle se recolhe numa faixa estreita; clique para abrir. Numa janela estreita demais para quatro colunas, ela começa recolhida.
- Um cartão concluído oferece "Review diff" quando há mudanças, e depois "Open PR", ou "View PR" quando o Orpheus já conhece o pull request.
- A barra lateral guarda Office, Automations, Spend e Archived em "More". Um projeto com muitas tarefas mostra 6 delas (todas as que esperam por você, depois as em andamento, as prontas e as mais novas) e "N more" para o resto.
- Com um agente na tela, a busca (`Ctrl K`) oferece primeiro o diff, o pull request, Pause, End e Resume dele. Ela também encontra as sessões abertas fora do Orpheus.

### A tela do agente

- O painel lateral inclui **Info**, **Diff** e **PR**. Arraste a borda para ajustar a largura. Use a visualização dividida para ler e responder a outra conversa ao lado da tarefa atual. A lista inclui apenas tarefas com chat.
- Claude Code, Codex, OpenCode e Antigravity oferecem **Chat** e **Terminal** para a mesma sessão. O chat lê o histórico do provedor e envia mensagens ao terminal. Clique numa chamada de ferramenta para ver a saída. Responda a perguntas e pedidos de permissão no chat. Use o terminal para entrar na conta, autorizar pastas e interagir com menus. A tecla `Esc` interrompe o turno.
- O **chat em streaming**, ligado nas tarefas novas, mostra as respostas enquanto são escritas, nos quatro provedores. Permissões e perguntas são respondidas no chat, as imagens vão junto com a mensagem e não há terminal. Desligue-o nas opções de uma tarefa nova para usar o terminal do provedor. A saída do setup aparece no chat, onde um setup que falhou pode rodar de novo ou ser pulado.
- `/goal <condição>` mantém o agente trabalhando até a condição ser cumprida. O objetivo aparece acima da caixa de mensagem, onde pode ser limpo.
- O botão de alto-falante de uma resposta a lê em voz alta com a voz do sistema. No Linux, ele precisa do `espeak-ng`.
- Você pode abrir uma tarefa encerrada para ler a conversa sem iniciar o provedor. Enviar uma mensagem retoma uma sessão compatível com ID salvo, mesmo depois de reiniciar o serviço.
- Digitar `/` no começo de uma mensagem do chat abre um menu de comandos (e, no Claude, as skills dele): setas para mover, `Enter` ou `Tab` para completar, `Esc` para fechar. Comandos que abrem um diálogo ficam para o terminal.
- Com a tarefa encerrada, **Ao retomar** permite definir modelo, esforço e permissões para a próxima execução. **Padrão da CLI** usa as permissões do provedor. O Codex oferece leitura, escrita na pasta com aprovação sob demanda ou escrita automática.
- Abra **Editor** para usar o editor integrado. Você também pode abrir um programa externo ou instalar o code-server nas configurações. Links no chat, nos resultados de ferramentas e no diff levam ao arquivo no editor integrado.
- O editor mantém as alterações ao trocar de tarefa ou abrir as configurações. Salve antes de sair do aplicativo. Se o arquivo mudou no disco, copie suas edições antes de escolher **Recarregar do disco**. Arquivos binários ou com UTF-8 inválido não podem ser salvos como texto.
- Os diagnósticos integrados funcionam de imediato. **Permitir ferramentas locais** autoriza linters, formatadores e scripts de compilação a executar código na pasta. Revise o projeto antes de autorizar. Você pode revogar a permissão a qualquer momento. Ela expira ao reiniciar o serviço.
- A aba Info mostra a pasta, o branch e o gasto da tarefa, o coordenador, os workers e as mensagens entre bots, além dos arquivos de memória, do contexto em uso, das regras, skills, servidores MCP e hooks que moldam o agente. Ela só os lê, e nunca mostra argumentos, variáveis de ambiente ou cabeçalhos de MCP. Skills, servidores e hooks que vêm de plugins não são listados.

### O navegador

- A aba **Navegador** de uma tarefa mostra páginas desta máquina e abre qualquer outro site em um Chrome, Chromium, Brave, Edge ou Vivaldi instalado, que roda sem janela. `ORPHEUS_BROWSER` indica outro.
- Os logins ficam em um perfil separado do seu navegador de sempre. O ícone de pessoas adiciona perfis e apaga os logins deles. Alguns sites, e as passkeys, precisam de **Entrar em uma janela**: o mesmo perfil abre em uma janela normal; feche-a para continuar no Orpheus.
- Escolha um elemento ou tire um screenshot para mandar ao chat. O círculo grava um vídeo de até 10 minutos, salvo em WebM em `recordings/`, na pasta de dados.
- Os agentes não usam este navegador nem os logins dele. Eles só alcançam a prévia de páginas locais.

### Sessões abertas fora do Orpheus

Uma sessão do Claude Code iniciada em outro terminal aparece em cerca de 5 segundos: em Sessions (Sessões) na barra lateral, abaixo dos projetos, com um ponto de trabalhando ou parada e a pasta dela. Ali, Outside Orpheus (Fora do Orpheus) abre a lista inteira, que também tem as sessões encerradas nos últimos 7 dias, inclusive as de pastas que não são projetos. Abrir uma mostra a conversa, somente para leitura.

"Continuar aqui" transforma uma sessão encerrada em tarefa e a retoma na mesma pasta, sem worktree. Numa sessão ainda aberta o botão é "Continuar uma cópia aqui": ele bifurca a conversa, então a original segue sozinha, e as duas editam a mesma pasta. O Orpheus lê os arquivos que o Claude Code guarda em `~/.claude` (ou `CLAUDE_CONFIG_DIR`). Sessões externas do Codex e do Antigravity são somente leitura porque o Orpheus não consegue confirmar se outro processo ainda está usando a conversa.

### Terminais de projeto

- O ícone de terminal num projeto da barra lateral, “New terminal” no menu do botão direito dele, ou “New terminal in \<projeto\>” na busca (`Ctrl K`) abre um shell na raiz do projeto. Um projeto pode ter vários; eles são listados abaixo dele, depois das tarefas.
- Eles não são tarefas: não têm cartão, não contam no limite de agentes e nunca notificam você. Para um terminal numa worktree ou com cartão próprio, crie uma tarefa com o agente Terminal.
- “Close” na tela dele, ou o X na barra lateral, encerra na hora o shell e o que roda nele, sem perguntar. Um shell que termina sai da lista sozinho. Os terminais continuam abertos quando você fecha a janela, mas não quando o daemon para.

### Revisão, pull requests e merge

- Os comentários deixados no diff são enviados ao agente como uma instrução só.
- A aba PR de uma tarefa com worktree lista os checks do pull request e os comentários de revisão não resolvidos, lidos com o `gh`. O que você escolher é enviado como uma instrução só, com o final de cada log do GitHub Actions que falhou, e um agente que já saiu é retomado para recebê-la. Comentários de quem não é colaborador começam desmarcados.
- **Pull requests**, em Mais na barra lateral, lista os de um projeto: abertos, à espera da sua revisão, seus e fechados. Leia a conversa e os arquivos, comente em linhas, responda, resolva, aprove, peça mudanças ou faça o merge. A revisão é enviada para o commit que você leu. **Trabalhar nele** inicia uma tarefa no branch do pull request; um que vem de um fork ganha um branch local que não envia de volta.
- "Approve and merge" usa `gh pr merge` quando há um pull request aberto. Senão, roda `git merge --no-ff` no branch de onde a worktree foi criada, e aborta o merge se houver conflito.
- Com "Auto-fix CI" ligado (por tarefa, ou para tarefas novas em Settings), o GitHub é consultado a cada 3 minutos (dá para mudar em Settings), e os checks que falharam e os comentários novos de colaboradores vão para o agente quando ele está livre e todos os checks terminaram. Ele para depois de 3 rodadas, ou quando o pull request é mesclado ou fechado. Um agente que já saiu é deixado em paz.

### Coordenadores e disputas

- Um coordenador (“Coordinate” numa tarefa nova) divide a tarefa entre agentes workers com `orpheus worker` e encerra o turno. Cada worker reporta uma vez com `orpheus worker done`, o que acorda o coordenador; um worker que sai, fica calado, espera 10 minutos por uma resposta ou passa 30 minutos sem imprimir nada no meio do turno também o acorda (os dois tempos podem ser mudados em Settings). Os workers usam a pasta dele ou ganham um branch próprio, no máximo 4 ao mesmo tempo (2 economizando tokens).
- Quando você tem bots, “Coordinate” os lista como a equipe da tarefa, todos marcados. O coordenador recebe os nomes e as funções, escolhe pela função e não consegue iniciar um bot que você desmarcou; agentes comuns são sempre permitidos. “Coordenar com este bot”, num bot, abre uma tarefa nova com ele como coordenador.
- Uma disputa dá a mesma tarefa a 2 a 4 agentes (2 economizando tokens), cada um no seu branch `race/`. Escolher um para e arquiva os outros e remove as worktrees deles; os branches ficam.

### A tela Orchestration

- Ela desenha cada coordenador com seus workers, e cada bot com as sessões que abriu ao mandar mensagem para outro bot, de cima para baixo: o agente principal em cima, os workers embaixo. Quando eles conversam, uma etiqueta percorre a linha de quem envia até quem recebe: tarefa, pergunta, resposta ou relatório (verde, ou vermelho quando algo deu errado). Linha contínua é um worker; tracejada, uma mensagem ou passagem de trabalho. Agentes sem ligação ficam só no quadro.
- Arraste o fundo para se mover e use a roda do mouse para o zoom. Os cartões também podem ser arrastados e ficam onde você os deixar; os botões no canto controlam o zoom, mostram tudo ou devolvem ao lugar os cartões movidos.
- Clique num cartão para abrir o agente numa barra lateral, sem sair do canvas: o chat do Claude, com um botão para o terminal dele, ou o terminal dos outros agentes. Enquanto o terminal aparece ali, ele fica com a largura da barra lateral. `Esc` fecha a barra, menos enquanto você digita.

### Automações

As automações rodam um prompt num horário (de hora em hora, diário, dias úteis, semanal ou cron, no horário do computador), enquanto o daemon estiver de pé. Um comando de verificação opcional pula a execução quando falha. A execução também é pulada enquanto a anterior ainda trabalha ou o limite de agentes foi atingido; uma já concluída é parada para abrir espaço, e o cartão dela pode ser retomado. Uma execução perdida por menos de 30 minutos acontece quando o daemon inicia. Os comandos do `.orpheus.toml` do projeto precisam já ter sido aprovados.

### Gasto e limites

- O gasto é lido das transcrições no fim de cada turno, subagentes incluídos. Os valores são estimativas pelos preços de tabela, que você pode mudar em Settings; uma assinatura não é cobrada por token.
- "Plan limits", na tela Spend, mostra quanto dos limites dos planos do Claude e do Codex foi usado e quando cada janela reinicia, com um aviso a partir de 80% ali e na barra lateral; em 100%, os cartões dos agentes parados dizem quando. Os números são os que os agentes recebem junto das respostas: o Claude Code os entrega a uma status line que o Orpheus configura (planos Pro e Max do claude.ai; a sua continua rodando e é a que aparece), e o Codex os escreve nas transcrições, lidas no fim de cada turno. Nenhuma credencial é lida.
- "Save tokens" (por tarefa, ou como padrão em Settings) escolhe um modelo e um esforço mais baratos, pede respostas curtas e limita as mensagens entre bots. Ligado como padrão, menos agentes podem rodar ao mesmo tempo. A tela Spend pode filtrar para comparar os dois.
- Um cartão do Claude com o contexto em 70% ou mais tem o botão "Compact" enquanto o agente está livre. Em Settings, Token saving há mais duas opções, desligadas por padrão: **Compact by itself at** 70, 80 ou 90% manda `/compact` a um agente Claude livre, uma vez a cada vez que ele passa do limite; **Warn when a task spends over** um valor em dólares avisa uma vez, anota no cartão e para os reenvios automáticos do `check` e do Auto-fix CI daquela tarefa até você mandar uma mensagem.

## Bots e mensagens

Cada bot fica em `~/.orpheus/bots/<nome>/` (`bot.json`, `SOUL.md`, `MEMORY.md`). Apagar um bot move a pasta dele para `~/.orpheus/deleted-bots/`.

De dentro de um agente:

```sh
orpheus send --to bot:<nome> --type question --subject "..." --body "..."
orpheus send --to bot:<nome> --type handoff --worktree meu-branch --body-file PLAN.md
orpheus ls
```

## Atalhos de teclado

| Teclas | Ação |
|---|---|
| `Ctrl N` | nova tarefa |
| `Ctrl K` | buscar |
| `Alt N` | abrir a Sua vez; de novo vai ao próximo item |
| `Alt B` | quadro |
| `Alt A` | automações |
| `Ctrl Shift B` | mostrar ou esconder a barra lateral do agente |
| `Alt Shift Y` | permitir o pedido de permissão que está na tela |
| `Alt Shift N` | negar o pedido |
| `Alt Shift J` | pular para o próximo item da Sua vez |
| `j` / `k` | próximo arquivo do diff, ou o anterior |
| `v` | marcar o arquivo como visto e ir ao próximo não visto |

Eles podem ser mudados em Settings.

## Daemon em segundo plano

- Os agentes rodam num daemon em segundo plano (`orpheus-app daemon`), iniciado pelo app e acessado por `orpheus.sock` na pasta de dados. O log dele é o `daemon.log`, ao lado.
- "Quit" na bandeja, ou fechar a janela, deixa os agentes e os terminais de projeto rodando. "Quit and stop agents" encerra todos eles e o daemon. As notificações só aparecem com o app aberto.

## Configuração

### Provedores, contas e backups

- Em **Configurações → Provedores**, escolha com o que as novas tarefas começam (ou **Perguntar sempre**), configure o executável e adicione perfis de conta. Use uma pasta separada para cada conta, com caminho absoluto ou iniciado por `~`. Entre na conta pelo perfil. Perfis do OpenCode e do Antigravity que compartilhavam a pasta padrão podem exigir um novo login.
- Desativar o provedor impede iniciar ou retomar tarefas com ele. **Mostrar em Uso** controla a exibição dos limites e gastos. Quando atingir o limite, selecione outra conta manualmente.
- Você pode adicionar CLIs personalizadas e usá-las em disputas. Coloque entre aspas os argumentos com espaços. As predefinições do Aider enviam uma mensagem e encerram a execução após a resposta.
- **Exportar JSON** inclui idioma, notificações, atalhos e preferências do editor. Restaure essas preferências usando um backup com versão do Orpheus. Configure comandos, provedores personalizados, credenciais, contas e máquinas remotas separadamente.

### Limpeza de worktrees

Em **Configurações → Worktrees**, encerre todas as tarefas que usam a worktree antes de removê-la. O Orpheus compara o commit atual com a base da tarefa e bloqueia a remoção se não conseguir verificar o estado. Guarde commits de um HEAD destacado em uma branch antes de prosseguir. A remoção forçada exige confirmação e descarta alterações locais e arquivos não rastreados. As branches são mantidas.

### Orpheus Reach

Ative o Reach na máquina remota, e gere um token de pareamento. Copie o token enquanto ele estiver visível. Neste computador, adicione a máquina usando o destino SSH, a porta remota do Reach e o token. Para uma conexão encaminhada manualmente, informe o endereço e a porta local do túnel. **Testar** verifica a autenticação pela mesma conexão usada pelas tarefas.

Selecione uma tarefa remota na barra lateral para ler o chat, enviar mensagens, usar o terminal ou editar arquivos. Mantenha o serviço atualizado nas duas máquinas. A conexão SSH requer `nc` na máquina remota. Quem tiver um token válido e acesso à porta poderá operar tarefas e editar arquivos. Guarde o token em segurança.

- O sinal de mais ao lado de uma máquina inicia uma tarefa nela, com os projetos e modelos que ela tem.
- **Mover para outra máquina** (clique direito em uma tarefa, ou **Mover** em uma remota) leva os commits, as mudanças não commitadas e a conversa para uma cópia do mesmo repositório. Arquivos ignorados pelo git ficam, o provedor começa uma sessão nova com a conversa como contexto, e a original é arquivada com a worktree. Tarefas de equipe, de disputa ou com vários repositórios não podem ser movidas.

### Celular e convidados

Ligue **Configurações → Celular e convidados**, escolha **Adicionar um celular** e escaneie o código. Ele vale uma vez, por 10 minutos. Pelo celular você acompanha e inicia tarefas, responde perguntas, manda imagens e lê diffs; terminais, configurações, segredos e logins não ficam disponíveis ali.

- **Esta máquina** só escuta localmente, para um túnel ou o Tailscale Serve na frente; coloque o endereço dele em **Endereço público**. **Rede local** é HTTP sem criptografia, que outros na rede podem ler.
- **Compartilhar…**, no menu de clique direito de uma tarefa, cria um link para outra pessoa, por até 7 dias. O convidado vê só a conversa e o diff daquela tarefa. Quem pode escrever dá instruções a um agente que roda comandos na sua máquina, então escolha bem; os pedidos de permissão continuam vindo só para você. Remova qualquer um na mesma página. Arquivar a tarefa encerra os links.

### Onde as coisas ficam

- As worktrees ficam em `~/.orpheus/worktrees/` (configurável em Settings), os bots em `~/.orpheus/bots/`, e o banco de dados e as configurações em `~/.local/share/orpheus/`. No Windows, `~` é a sua pasta de usuário e o banco de dados e as configurações ficam em `%LOCALAPPDATA%\orpheus\`.
- O app está em inglês ou português do Brasil. Ele segue o idioma do sistema até você escolher um em Configurações, Aparência, onde também fica o tema; a bandeja e as notificações seguem a mesma escolha.
- `ORPHEUS_HOME=<pasta>` mantém tudo dentro de uma pasta só.

### Preparação do projeto: `.orpheus.toml`

Um `.orpheus.toml` na raiz do projeto prepara cada worktree nova. A tela inicial e a tela de nova tarefa pedem confirmação antes de autorizar os comandos. Quando o conjunto muda, é preciso aprovar de novo. O comando `setup` roda com um ambiente limitado antes de iniciar o agente. Se falhar, Enter tenta de novo e `s` seguido de Enter inicia o agente sem ele. O comando `archive` roda antes da remoção da worktree. O Orpheus cria links para os caminhos em `shared` e copia os arquivos em `copy`. O Git ignora ambos.

```toml
setup = "npm install"
archive = "docker compose down"
check = "npm test"
shared = ["node_modules"]
copy = [".env"]
```

#### `check`: roda ao fim de cada turno

`check` precisa da mesma aprovação que o `setup`, e também vale para tarefas sem worktree. Ele é sempre lido do checkout principal do projeto, nunca de uma worktree, e roda na pasta do agente. Um comando não aprovado ou alterado não roda; o cartão diz que precisa de aprovação.

- Roda quando o turno de um agente termina (não em terminais comuns), se o diff for diferente do último conferido. É encerrado, com tudo o que iniciou, depois de 10 minutos, ou quando a tarefa é encerrada ou arquivada ou o daemon para. Roda um por vez em cada pasta.
- Não roda enquanto o agente tem workers trabalhando ou espera outro agente, nem para um worker que divide a pasta do coordenador.
- Se falhar, o fim da saída (últimos 4 KB) vai para o agente, no máximo **3 rodadas** seguidas; depois o cartão mostra “Check failed”. Um check que passa, ou uma mensagem sua, zera a contagem. Estouro de tempo só é mostrado.
- O resultado é descartado se o agente voltar a trabalhar ou o diff mudar enquanto ele roda; por isso o check não deve alterar arquivos que o git enxerga.
- O relatório de um worker com branch próprio fica retido até o check terminar; o coordenador recebe um relatório só, com uma linha sobre o resultado.

O resultado aparece no cartão, na fila, na tela da tarefa (com “Run the check again”) e na janela de merge, onde avisa sem bloquear. A notificação de “terminou” espera por ele.

## Solução de problemas

### O app não abre

Se o Orpheus avisar que o daemon não iniciou, veja o `daemon.log` na pasta de dados.

### Sem ícone na bandeja

Sem a `libayatana-appindicator`, o app roda sem ícone na bandeja. Instale-a e abra o Orpheus de novo.

### Os cartões do Codex não mudam de estado

O Codex só roda os hooks em que você confiou. Confie nos hooks do Orpheus quando ele pedir que você os revise.

## Limitações

- Os instaladores são para Linux (x86-64), macOS (Apple silicon e Intel) e Windows (x64). O do Windows ainda não é assinado, então o SmartScreen pode bloquear na primeira vez: escolha **Mais informações → Executar assim mesmo**.
- No Windows o [Git for Windows](https://gitforwindows.org/) é obrigatório: os comandos do projeto rodam no Git Bash dele (use `ORPHEUS_SHELL` para apontar outro `bash.exe`). Ative `git config --global core.longpaths true` se os caminhos das worktrees ficarem longos. Uma pasta compartilhada (`shared` no `.orpheus.toml`) vira um symlink, ou uma junction quando o Windows não permite symlinks, e um arquivo compartilhado vira um symlink ou, se não der, uma cópia.
- Arquivar uma tarefa com worktree para o agente antes no Windows, porque o Windows não apaga uma pasta em que um processo está trabalhando.
- O app de macOS não é assinado pela Apple, então precisa ser liberado à mão na primeira vez.
- Os agentes não sobrevivem a um reinício do computador (as conversas podem ser retomadas).
- Claude Code, Codex, OpenCode e Antigravity oferecem chat integrado. As tarefas com CLIs personalizadas usam o terminal.
- O cliente para celular é uma página web: não envia notificações, e não há app nas lojas.
- Mover uma tarefa começa uma sessão nova do provedor, com a conversa como contexto.

Veja o [roadmap](../ROADMAP.md) (em inglês).

## Contribuindo

Encontrou um bug ou tem uma ideia? [Abra uma issue](https://github.com/morfhq/orpheus/issues/new). Para rodar o Orpheus em desenvolvimento, rodar os testes ou enviar um pull request, veja o [CONTRIBUTING.pt-BR.md](../CONTRIBUTING.pt-BR.md).

## Licença

Copyright © 2026 Morf. Licenciado sob a [Licença MIT](../LICENSE).

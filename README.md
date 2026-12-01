# Entrega Fundos.NET — relatórios trimestrais CVM

Automação da entrega dos **Informes Trimestrais** (relatório de verificação de lastro) gerados no bate‑lastro:

| Administradora | Canais | O que a ferramenta faz |
|---|---|---|
| ID, Limine, Azumi | **Fundos.NET** → **Monday** | Envio Simples → Informes Periódicos → Informe Trimestral, um fundo por vez; baixa o protocolo oficial e move o PDF para *Publicados*. Depois anexa o PDF publicado no item do fundo no board `<ADM>-EXT` |
| Planner | **Monday** + **e‑mail** | Anexa cada PDF no item do fundo no board *PLANNER‑EXT 3° TRI de 2026* (ou zips "Parte N", `--zip`) e envia por e‑mail |
| Ativa | **E‑mail** | Zips de até 18 MB por e‑mail (de lastro@denvercontabil.com.br) com a lista dos fundos no corpo |
| Intra, Solis, Daycoval, QI Tech, RX | **Monday** | Board `<ADM>-EXT` configurado; anexa quando houver PDFs em `<ADM>\_Relatórios CVM` |

No Monday (workspace *Auditoria de Lastro*), o PDF vai para a coluna *Anexo Relat. CVM* do item cujo **CNPJ** bate com o
do nome do arquivo, no grupo do trimestre (`trimestre.grupoMonday`, ex.: "3° TRI 2026"). Itens que já têm um relatório
não recebem outro.

> Por que não o "Envio em Lote" do Fundos.NET? Ele só aceita XML de documentos **estruturados**; a lista de associações
> não tem o Informe Trimestral de FIDC (é PDF livre). Converter o PDF em XML não seria aceito. A ferramenta automatiza o
> Envio Simples em sequência, sem ninguém olhando.

## Instalação

```powershell
npm install
```

Crie `.env.local` (ignorado pelo git):

```
FUNDOSNET_ID_USER=<cpf>
FUNDOSNET_ID_PASS='<senha>'
FUNDOSNET_LIMINE_AZUMI_USER=<cpf>
FUNDOSNET_LIMINE_AZUMI_PASS='<senha>'
MONDAY_TOKEN=<token>
SMTP_PASS='<senha da caixa lastro@denvercontabil.com.br>'
```

Teste o login do e‑mail (não envia nada): `npm run cli -- email-teste`. Se o Microsoft 365 responder que o
*SMTP AUTH* está desligado, o TI precisa habilitar "Authenticated SMTP" para a caixa lastro@ (ou trocamos para a API do
Microsoft 365). Alternativa: `"transporte": "outlook"` na config, com o Outlook **clássico** configurado na máquina.

Pastas, trimestre, data de referência, board/grupo do Monday e destinatários ficam em
[config/administradoras.json](config/administradoras.json). **A cada trimestre** atualize `trimestre` (rótulo, `dataReferencia`
MM/AAAA, `pastaBase`) e `monday.grupo`.

O navegador usado é o Microsoft Edge já instalado no Windows.

## Uso (interface)

```powershell
npm run dev          # ou: npm run build ; npm start
```

Abra **http://127.0.0.1:4310**. O servidor escuta só na própria máquina (ele guarda credenciais e faz entregas
reais), e a API só aceita pedidos da própria página.

- **Painel** — feito para dizer o que fazer, sem números soltos. No topo: quantos clientes precisam de você, quantos
  já terminaram e quantos passos dá para rodar agora (as conexões ficam num botão só, que só chama atenção quando
  algo falha). Cada cliente que precisa de algo é **uma linha com uma frase e um botão** — o próximo passo que o app
  faz sozinho ("Enviar à CVM", "Organizar", "Anexar no Monday", "Gerar pacote"…) — e, ao lado, quantos itens
  precisam de uma pessoa ("10 para conferir"). Os tracinhos coloridos mostram as etapas (Relatórios → Envio CVM →
  Protocolos → Quadro interno → Pacote EXT → E-mail). Quem está em dia, aguardando algo que não é seu (ex.: pacote
  esperando relatórios ainda não feitos) ou sem relatórios vira só um nome no rodapé (o motivo aparece ao passar o mouse).
- **Fazer de uma vez** — quando dois ou mais clientes têm um passo de um clique pronto (anexar no quadro interno, gerar
  o pacote), o topo mostra "Fazer N de uma vez": roda um cliente depois do outro (dá para só simular todos, e parar
  depois do atual). Entregar na CVM e enviar e-mail nunca entram no lote.
- **Painel lateral** (clique no cliente) — o passo a passo na vertical, com o botão de cada etapa, e o que conferir
  **agrupado pelo que fazer**: "Na pasta errada" (é de outro cliente nosso), "Não são deste cliente na CVM",
  "Cancelados na CVM", "Faltando no Monday", "CNPJ de outro fundo no nome", "PDF repetido", "Sem CNPJ no nome",
  "No Monday, mas de outro administrador na CVM" — cada um com uma frase de instrução, o fundo, o CNPJ (clique copia) e
  o arquivo. Em "Para saber", sem contar como pendência: relatórios fora da pasta certa (o que o botão *Copiar* vai
  fazer) e fundos do Monday ainda sem relatório. Pastas, Monday, histórico e simulações ficam em "Mais informações".
- **Mover** — quando o problema se resolve tirando o PDF de onde está, o item tem o botão *Mover* (e o grupo,
  "Mover N"). Veja [Mover PDF para a pasta certa](#mover-pdf-para-a-pasta-certa).
- **Confirmação** — um botão principal e "Só simular" ao lado; limite, filtro e modo ficam em "Mais opções". Anexar
  no quadro interno e gerar o pacote (substituíveis) confirmam com um clique; entregar na CVM e enviar e-mail (sem
  volta) pedem para digitar `ENVIAR`.
- **Ao vivo** — atualiza a cada 10 s. Para quem entrega na CVM, o "a enviar" é conferido no próprio
  Fundos.NET (consulta HTTP leve, a cada ~30 s para o que segue pendente): o que um colega já entregou sai da contagem
  e aparece como "já entregue — PDF ainda na pasta", com o botão *Organizar* (salva protocolo e move para Publicados,
  sem enviar nada). Os boards do Monday são relidos a cada ~45 s.
- **Execuções** — histórico; cada execução mostra progresso ao vivo e, no fim, uma frase com o resultado ("Pronto: 178
  feitos. 1 precisa de alguém") e o botão de voltar ao painel; abaixo, filtros por status (problemas primeiro), busca,
  log e o `resultado.csv`.

## App publicado (Vercel)

**https://entrega-fundosnet.vercel.app** — mesmo painel, no padrão do Bate-carteira: só abre na rede do escritório
(`LASTRO_IPS_PERMITIDOS`; ou chave `LASTRO_CHAVE_ACESSO`) e usa o **Google Drive do computador de quem está usando**.

- **Navegador**: Chrome ou Edge, no computador que tem o Google Drive (G:). Na primeira vez, o painel pede para
  **escolher a pasta do trimestre** (ex.: `G:\Drives compartilhados\Auditoria de Lastro – 2º Semestre – 2026\3T2026`);
  depois o navegador só pede para *permitir acesso* a cada vez que é aberto.
- O navegador lê só as pastas que a config usa (nomes de arquivo) e manda esse retrato ao servidor, que monta o painel e
  o plano de cada execução. As execuções **rodam na aba**: cada PDF é lido do Drive e enviado à rota da ação; o que volta
  (protocolo, mover para Publicados, zips) é gravado no Drive pelo próprio navegador. **Mantenha a aba aberta** até
  terminar (dá para navegar pelo app; fechar a aba interrompe — o navegador avisa).
- Fundos.NET: o servidor usa um Chromium próprio (`@sparticuz/chromium`), uma requisição por fundo, sessão reaproveitada.
  Simular, Organizar e Enviar funcionam como no computador.
- Quadro interno e Pacote EXT: iguais ao computador; os zips do pacote são gerados no navegador.
- **Arquivos acima de 4 MB** (os zips do pacote, PDFs grandes) não cabem numa requisição da Vercel: vão pelo
  **Vercel Blob** (privado, apagado logo após o uso). Para habilitar: Vercel → projeto → *Storage* → *Create* → *Blob* →
  conectar ao projeto (cria `BLOB_READ_WRITE_TOKEN`) → *Redeploy*.
- E-mail e "Monday por fundo" continuam só no app do computador.
- O histórico de execuções do app publicado fica no navegador que as rodou.
- `/api/diagnostico` mostra o IP de saída, logins (Fundos.NET, Monday) e, com `?chromium=1`, testa o Chromium do servidor.

## Personalizar

Botão **Personalizar** no topo do app (e no canto da página inicial). Vale para o navegador de quem escolheu;
**Copiar**/**Colar** levam o tema para outro navegador ou colega.

- **Aparência** — combinações prontas; tema base (Preto, Grafite, Meia-noite, Areia, Floresta, Claro, Papel);
  cor de destaque; fundo da página, containers e bordas (cor sólida ou gradiente linear/radial/cônico com quantas cores
  quiser); arredondamento. Containers com cor do lado oposto do tema ajustam o texto sozinhos; o painel avisa quando o
  contraste fica baixo.
- **Administradoras** — cor de cada uma (sólida ou gradiente), mostrada como faixa, fundo tingido ou borda no painel e
  como marca no histórico; "Colorir todas" distribui cores automaticamente.
- **Página inicial** — cor da escultura (tingida no próprio WebGL, inclusive com gradiente), intensidade, fundo,
  palavra ao fundo e destaque do título, com prévia.
- Seletor de cor: hex + opacidade, paleta filtrável em português ou inglês, espectro livre, conta-gotas, recentes;
  paradas do gradiente arrastáveis (clique na barra adiciona; Delete remove). Desfazer com Ctrl+Z.
- O tema é aplicado por um script no `<head>` antes da primeira pintura (sem "piscar" o padrão).

## Conferência CVM × Monday (antes de publicar)

Antes de entregar qualquer fundo — Fundos.NET, pacote do board EXT ou e‑mail — a ferramenta confere:

1. **CVM**: no cadastro oficial de fundos e classes (dados abertos da CVM, `registro_fundo_classe.zip`, atualizado
   todo dia), o CNPJ do arquivo tem como **administrador** — ou **gestor**, para clientes que são gestoras (RX, Solis)
   — o CNPJ configurado em `administradoras[].cvm`;
2. **Monday**: no quadro interno (grupo do trimestre), o item desse CNPJ é do mesmo **Cliente**.

Se algo não bate, o fundo **não é publicado** (status `DIVERGENTE`) e o painel lateral mostra o motivo, por exemplo
"Na CVM o administrador é VORTX DTVM LTDA., não Azumi" ou "No Monday o fundo é do cliente LIMINE". Também segura
fundo cancelado na CVM antes da data-base e CNPJ que não existe no cadastro. Fundo em liquidação ou com item repetido
no Monday aparece só como aviso.

- **Fundos.NET** e **e‑mail**: o fundo divergente fica de fora; os demais seguem.
- **Pacote**: é um só, então não sai enquanto houver divergência.
- Para publicar mesmo assim (ex.: troca de administrador que a CVM ainda não refletiu), marque o fundo em
  *Liberar* na janela da execução — vale só para aquela execução. Na linha de comando: `--liberar <CNPJ>[,<CNPJ>]`.
- O cadastro é baixado inteiro (~7 MB) e cruzado aqui; nenhum CNPJ é enviado para consulta. Fica em cache por 6 h
  (`data/cvm/`); se a CVM estiver fora do ar, usa a última cópia de até 7 dias (com aviso). Sem cadastro e sem
  Monday, nada é enviado.

```powershell
npm run cli -- conferir            # todas as administradoras: o que não pode ser publicado e por quê
npm run cli -- conferir AZUMI
```

## Conferência Monday × pasta (tem relatório para cada fundo?)

Todo fundo que o quadro interno lista para o cliente (grupo do trimestre, coluna "Cliente") precisa de um relatório
onde o app lê — Publicados, pasta de envio ou de relatórios. A etapa **Relatórios** do painel mostra quantos têm e,
para os que faltam:

- **achado em outra pasta** (rascunho revisado, subpasta esquecida, raiz): o app procura pelo CNPJ nas pastas de
  relatórios do cliente — a pasta "de relatórios" acima de cada pasta configurada (ex.: `ID\_Relatórios CVM`) e as de
  `pastas.busca` — e oferece **Copiar**: para Publicados quando já há protocolo (entregue na CVM), senão para a pasta
  de envio. Copia, não move; nunca sobrescreve; pastas de protocolos e de versões antigas (`_substituídos`) ficam fora;
- **de outro administrador na CVM** (transferido, item no cliente errado): não é cobrado; o painel sugere mover o item
  para "Pré-Operacional/Transferidos/Encerrados";
- **sem relatório em lugar nenhum**: aparece só para saber (o relatório ainda não foi feito). O pacote não é sugerido
  enquanto faltar relatório de algum fundo do Monday.

O CNPJ do Monday é conferido pelos dígitos verificadores; se a coluna de dígitos estiver errada (ou sem o zero da
frente), vale a coluna formatada (`colunaCnpjAlternativa`).

```powershell
npm run cli -- cobertura            # todas: fundos do Monday sem relatório e onde o PDF foi achado
npm run cli -- cobertura LIMINE --copiar
```

## Mover PDF para a pasta certa

No painel lateral, os itens que se resolvem mudando o PDF de pasta têm o botão **Mover**. A janela já vem com a opção
indicada marcada, mostra cada arquivo com o destino (dá para desmarcar algum) e deixa escolher outra:

| Onde aparece | Já vem marcado |
|---|---|
| **Na pasta errada** (pela CVM, é de outro cliente nosso) | **Pasta certa** do outro cliente: Publicados, se ele já entregou na CVM (protocolo na pasta ou no quadro interno); senão a pasta de envio/relatórios (o NIX vai para a pasta NIX dele). Se ele **já tem** relatório desse fundo, vem marcado *Tirar da entrega*, para não ficar com dois. |
| Não são deste cliente na CVM · Cancelados na CVM · Sem CNPJ no nome | **Tirar da entrega**: subpasta `_fora da entrega` ao lado do arquivo |
| PDF repetido | **Versão antiga**: subpasta `_substituídos` ao lado — nenhum arquivo vem marcado; você escolhe qual sai |
| Relatório fora da pasta certa | **Pasta certa** (a mesma do *Copiar*; mover leva o próprio arquivo) |

Em qualquer caso dá para escolher **Outra pasta**: qualquer pasta de relatórios configurada, de qualquer cliente
(envio, Publicados, revisões, NIX). No "Mover N" do grupo, *Sugerido* manda cada um para onde o app indica para ele.

- O app não lê as subpastas `_fora da entrega` e `_substituídos` (nem na conferência Monday × pasta): o PDF sai da
  entrega sem ser apagado.
- **Nunca sobrescreve**: se já houver arquivo com o mesmo nome no destino, aquele PDF fica onde está e o aviso diz por quê.
- **Desfazer**: o aviso de pronto tem o botão *Desfazer* (volta o que foi movido). No computador cada lote fica
  registrado em `data/movimentos.jsonl`.
- No computador quem move é o servidor, e ele só aceita como destino as pastas configuradas ou as subpastas ao lado do
  arquivo. No app publicado quem move é o navegador, pela pasta do trimestre conectada.
- `npm run cli -- conferir` mostra a pasta certa de cada fundo "na pasta errada".

## Pastas na configuração

- **Curinga** no último trecho: `"PLANNER\Relatórios CVM\PARTE *"` lê todas as `PARTE N` que existirem (pasta nova
  entra sozinha).
- **`revisoes`**: versões refeitas depois do envio (ex.: `"PLANNER\Relatórios CVM\CONCLUIDOS *"`) substituem a da
  origem com o mesmo CNPJ.
- **`busca`**: onde mais procurar relatórios que faltam (ex.: `"LIMINE\_DRAFT\REVISADOS"`).
- PDF sem CNPJ que não parece relatório (boleto, escritura…) é ignorado; o mesmo relatório gerado duas vezes (nome igual
  com `_1` ou ` (2)` no fim, mesmo tamanho) conta uma vez só. Dois PDFs diferentes para o mesmo CNPJ continuam travando
  — e, se o nome de um deles não bate com o fundo daquele CNPJ na CVM, o painel aponta que o CNPJ do nome está trocado.

## Uso (linha de comando)

Tudo roda em **simulação** por padrão: confere arquivos, CNPJs, duplicidades e o que já foi entregue, sem enviar nada.
Envios reais exigem `--enviar` e confirmação digitando `ENVIAR`.

```powershell
npm run cli -- config                       # pastas, contagem de PDFs, credenciais
npm run cli -- arquivos PLANNER             # PDFs encontrados e CNPJ lido de cada nome

npm run cli -- fundosnet ID                 # simula: já enviado? formulário preenchido e validado pelo site
npm run cli -- fundosnet ID --enviar        # envia de verdade (+ protocolo + move para Publicados)
npm run cli -- fundosnet ID --enviar --limite 1   # primeiro envio supervisionado
npm run cli -- protocolo ID 64780387000129  # gera o PDF do protocolo oficial de uma entrega já feita

npm run cli -- monday PLANNER               # simula: casa PDFs × itens do grupo pelo CNPJ
npm run cli -- monday PLANNER --enviar      # anexa no Monday

npm run cli -- email PLANNER                # simula a divisão em e-mails
npm run cli -- email PLANNER --rascunho     # gera .eml em data/jobs/.../emails para conferir (abre no Outlook)
npm run cli -- email PLANNER --enviar --para lastro@denvercontabil.com.br --limite 3   # teste interno
npm run cli -- email PLANNER --enviar       # envia para os destinatários da config
```

PDFs com o mesmo CNPJ em duas pastas ficam **fora** do e‑mail (status `DUPLICADO`) até alguém apagar a versão errada.

Opções úteis: `--limite N`, `--filtro <trecho do nome ou CNPJ>`, `--pasta <outra pasta>`, `--visivel` (mostra o navegador).

Cada execução grava em `data/jobs/<data>-<tipo>-<adm>/`: `resultado.csv` (abre no Excel), `log.txt` e prints de erro.

### Status por arquivo

| Status | Significado |
|---|---|
| `PRONTO` | Simulação ok — seria enviado/anexado |
| `ENVIADO` / `ANEXADO` / `EMAIL` | Entregue |
| `JA_ENVIADO` | O Fundos.NET já tem entrega dessa data de referência (mostra data e versão) |
| `JA_ANEXADO` | O item do Monday já tem esse arquivo |
| `SEM_CNPJ` | Nome do arquivo sem CNPJ de 14 dígitos — renomear |
| `DUPLICADO` | Dois PDFs com o mesmo CNPJ (ex.: cópia `_1`, ou CNPJ errado num deles) — deixar só o certo |
| `SEM_ITEM` | Nenhum item do Monday com esse CNPJ no grupo do trimestre |
| `FUNDO_NAO_ENCONTRADO` | A conta do Fundos.NET não enxerga esse CNPJ |
| `DIVERGENTE` | Conferência CVM × Monday: administrador/gestor na CVM ou Cliente no Monday não batem — não publicado |
| `ERRO` | Ver detalhe e o print em `artefatos/` |

## Pacote do trimestre (board EXT) e quadro interno

**Pacote EXT** — em vez de um PDF por fundo no board da administradora, vão **dois zips** em linhas próprias do grupo
do trimestre: `📦 Relatórios 3T2026` e `📦 Protocolos 3T2026`. Antes, a ferramenta monta no Drive, com nomes
padronizados e em pastas separadas (os originais não são renomeados):

```
<ADM>\_Pacote 3T2026\Relatórios CVM\CVM_<CNPJ>_<NOME>_3° TRIMESTRE.pdf
<ADM>\_Pacote 3T2026\Relatórios NIX\NIX_<CNPJ>_<NOME>_3° TRIMESTRE.pdf
<ADM>\_Pacote 3T2026\Protocolos\<CNPJ>_Informes_Periódicos_-_Informe_Trimestral_09-2026.pdf
```

O botão **Gerar pacote** só libera quando não há PDF na pasta a enviar, todo publicado tem protocolo, não há CNPJ
duplicado/sem CNPJ e a conferência CVM × Monday não acusa divergência (o painel mostra o motivo do bloqueio).
Gerar de novo substitui o zip anterior.

**Quadro interno (Lastro 2026)** — por fundo (CNPJ + coluna "Cliente"), anexa o protocolo com o nome padrão na coluna
*Protocolos*; quem já tem é pulado. Roda em seguida ao envio no Fundos.NET (opção marcada por padrão).

Padrões de nome em `config/administradoras.json` → `nomes`; texto do trimestre em `trimestre.extenso`.

## Protocolos

Depois do envio, o Fundos.NET mostra o protocolo na própria página (bloco com o botão *Imprimir*). A ferramenta
salva esse protocolo oficial em PDF direto na pasta de protocolos (ex.: `0.Protocolos\<FUNDO>_<CNPJ>.pdf`) — o mesmo
"Imprimir → salvar PDF → mover para a pasta" que era feito à mão. O modo **Organizar** faz isso também para:

- PDFs que outra pessoa já entregou e que continuam na pasta de origem (protocolo + mover para Publicados);
- PDFs em Publicados sem protocolo identificável (por CNPJ no nome ou pelo nome do fundo).

O painel mostra "X de Y publicados com protocolo" por administradora.

## Salvaguardas

- **Senha do Fundos.NET recusada não é tentada de novo** (a conta é compartilhada; tentativas erradas seguidas podem
  bloqueá-la). A recusa fica guardada pela credencial — em `data/` no computador — e trocar a senha na configuração
  libera na hora. O painel mostra "Senha do Fundos.NET recusada" no cliente; o diagnóstico só testa de novo com
  `/api/diagnostico?testarFnet=1`.

- Antes de enviar, o nome do fundo no arquivo é comparado com o nome que o Fundos.NET tem para o CNPJ; se não houver
  nenhuma palavra em comum, **o envio daquele PDF é bloqueado** (evita entregar o relatório no fundo errado por CNPJ trocado).

- Antes de cada envio a ferramenta consulta *Documentos Enviados*; o próprio Fundos.NET também bloqueia uma segunda entrega
  da mesma data de referência — seguro mesmo com alguém enviando manualmente com a mesma conta ao mesmo tempo.
- Depois de enviar, só marca `ENVIADO` se a entrega aparecer em *Documentos Enviados*.
- PDFs nunca são sobrescritos ao mover; protocolos com nome repetido ganham sufixo `(2)`. O botão *Mover* do painel
  pula o arquivo se já houver um com o mesmo nome no destino.

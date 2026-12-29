import type { Guide } from "./types";

/** The guide to the whole app in Portuguese (see `en.ts`). */
export const guidePt: Guide = [
  {
    id: "start",
    title: "Primeiros passos",
    body: [
      "O MobSimLab permite planejar o transporte público num mapa real: desenhe linhas de ônibus, bonde, metrô e trem, teste se elas circulam no horário e estime quanto custam e o que trazem.",
      "A **página de projetos** lista os projetos que você pode abrir. **Novo projeto** pede um nome, a área, o ponto de partida (uma rede vazia ou a cópia de outro projeto) e os modos que você pretende usar; depois o projeto abre em **Criar**. Abra o menu de um projeto (o botão ⋯, um clique com o botão direito ou um toque longo no celular) para renomear, compartilhar, gerenciar o acesso, duplicar, arquivar ou excluir, ou para **Salvar como arquivo .mslab**, que guarda o projeto inteiro para você manter uma cópia ou levá-lo a outro MobSimLab.",
      "Proprietários e editores alteram um projeto; comentaristas adicionam comentários; leitores apenas olham. Seu papel em cada projeto aparece no cartão dele.",
    ],
  },
  {
    id: "top-bar",
    title: "A barra superior",
    body: [
      "**MSL** leva você de volta à página de projetos (no celular, é a seta de voltar). Ao lado fica o nome do projeto: se você pode alterar o projeto, clique no nome para renomeá-lo e pressione Enter ou clique fora para manter o novo nome, ou Escape para deixá-lo como estava.",
      "O símbolo depois do nome diz se o seu trabalho está salvo. Tudo é salvo um instante depois de cada alteração; não há botão Salvar. Uma **marca verde** significa salvo, **setas cinzas** significam salvando, um **aviso amarelo** significa que a conexão caiu e suas alterações ficam neste dispositivo enquanto o MobSimLab continua tentando, e um **erro vermelho** significa que o servidor recusou a alteração: clique nele para tentar de novo. Aponte para o símbolo para ler os detalhes.",
      "As abas vêm em seguida: **Sim Lab**, **Criar**, **Esquema**, **SIG**, **Tabelas** e **Preferências**, mais uma aba para cada plugin que o projeto usa. No celular, ficam na parte inferior da tela.",
      "À direita estão **Desfazer** e **Refazer** (também ⌘Z ou Ctrl+Z, e ⌘⇧Z ou Ctrl+Y), o **Histórico de versões**, as pessoas que têm o projeto aberto e a sua foto, que abre o seu menu.",
    ],
  },
  {
    id: "menu",
    title: "Seu menu",
    body: [
      "Clique na sua foto no canto superior direito. Sua foto vem do login da sua organização (Authentik, por exemplo); quando você a troca lá, o MobSimLab mostra a nova em até uma hora ou no seu próximo login. Sem foto, você vê suas iniciais.",
      "**Configurações do usuário** mostra seu nome, e-mail e papel vindos do login, e o seu idioma. A aba **Configurações do aplicativo** guarda o tema (claro, escuro ou o do dispositivo), áreas de toque maiores, movimento reduzido e as ferrovias existentes no mapa. As configurações são salvas na sua conta, então acompanham você em outros dispositivos.",
      "**Agentes conectados** lista os aplicativos de IA que você conectou. Proprietários e administradores também veem **Configurações de administração**: usuários, regras de cadastro e o registro de auditoria.",
      "**Guia** abre este texto, **Fazer a visita** (dentro de um projeto) aponta para cada parte da tela, uma por vez, e **Sobre o MobSimLab** mostra a versão, a licença e links para o código-fonte e a documentação.",
    ],
  },
  {
    id: "map",
    title: "O mapa",
    body: [
      "Arraste para mover, role ou faça o gesto de pinça para aproximar, e arraste com o botão direito ou com dois dedos para girar e inclinar. A caixa de **busca** encontra uma cidade, rua, estação ou endereço.",
      "O botão **Camadas** lista todas as camadas que o mapa pode mostrar: as vias, estações, linhas de serviço, paragens de autocarro, depósitos, configurações de ruas e regiões do projeto, as camadas da ferramenta aberta, camadas auxiliares (edifícios perto da rede, ruas usadas pelas linhas) e imagens. A camada de cima é desenhada por cima: arraste uma camada pela pega para mudar a ordem, ligue-a ou desligue-a e abra as suas definições para a opacidade (e, nas imagens, um modo de mistura como multiplicar para o relevo sombreado). Abaixo, o grupo dos mapas base funciona da mesma forma, sempre por baixo das camadas: o mapa OpenFreeMap (o seu estilo escolhe-se nas definições), os seus nomes de locais e ruas, e cada imagem aérea ou de satélite. Ligue as que precisar e ordene-as, por exemplo imagens aéreas sobre o mapa com os nomes por cima.",
    ],
  },
  {
    id: "street-lines",
    title: "Criar: linhas de rua",
    body: [
      "Em **Criar**, escolha **Rota de rua** para desenhar linhas de ônibus, BRT, trólebus e ônibus intermunicipal nas ruas. Aproxime até o nível da rua; as ruas carregam sozinhas conforme você move o mapa.",
      "Escolha o modo e dê um nome à linha, depois clique no mapa para colocar paradas: a rota segue as ruas que o veículo pode usar, de parada em parada. Arraste uma parada para movê-la. O painel mostra o comprimento da linha, o tempo de percurso, o intervalo, o horário e a garagem, e lista os problemas.",
      "**Garagens** faz parte da ferramenta de rota de rua: coloque uma garagem e organize seus estacionamentos e edifícios; as linhas começam e terminam o dia ali.",
    ],
  },
  {
    id: "railways",
    title: "Criar: ferrovias",
    body: [
      "Escolha **Rota ferroviária** para projetar em escala linhas de bonde, VLT, metrô, trem urbano, regional, intermunicipal e de alta velocidade: estações, vias, chaves e cruzamentos.",
      "Escolha primeiro o modo: a bitola, o espaçamento entre vias, os raios de curva, as rampas, as velocidades e as plataformas vêm dele. Desenhe as estações, depois as vias entre elas, e acrescente chaves onde as linhas se encontram. O editor confere o desenho com as regras de projeto do modo enquanto você trabalha e mostra as alturas e rampas ao longo da via.",
      "As linhas correm sobre as vias: dê a cada uma suas paradas, trem e intervalo, e pressione **Executar simulação** no Sim Lab, que planeja seu horário. O Sim Lab, o Esquema e as Tabelas leem as linhas planejadas.",
      "Outras ferramentas dos plugins do projeto, como teleféricos, balsas ou bicicletas de carga, aparecem ao lado de Rota de rua e Rota ferroviária.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Testar o sistema** executa o projeto no servidor: uma **Simulação completa** pelos anos de simulação ou **Um período** de um dia. Marque o que deve calcular: **Encontrar a capacidade máxima**, **Estimativas de passageiros**, **Simular picos nas ruas** (as linhas de rua no trânsito, das garagens e de volta) e **Contar conflitos de veículos**.",
      "A consola de mensagens mostra cada passo enquanto corre; depois veja a reprodução no mapa. Os anos de simulação definem-se em **Preferências**, **Calendário e anos**.",
      "**Tempo de viagem A → B** planeia viagens porta a porta na sua rede depois de correr uma simulação completa: clique em A, depois em B, e escolha **Partida às** ou **Chegada até**.",
      "As execuções ficam guardadas em **Simulações guardadas** com o cenário que simularam, para que outros as possam abrir. As Tabelas tiram a procura da última simulação completa com **Estimativas de passageiros**. Para usar uma anterior, carregue em **Mostrar em Tabelas** por baixo dela.",
    ],
  },
  {
    id: "schematic",
    title: "Esquema",
    body: [
      "A aba **Esquema** desenha todas as linhas do projeto como um mapa de transporte, com trechos retos e de 45° e estações compartilhadas como conexões, e cada linha sozinha como um mapa em faixa. Paradas de linhas diferentes com o mesmo nome e próximas entre si são uma única estação. Exporte os mapas como imagens e desenhe zonas tarifárias no mapa da rede para tarifas por zona.",
    ],
  },
  {
    id: "gis",
    title: "SIG",
    body: [
      "**Ruas**: toque numa rua para a organizar você mesmo, troço a troço (faixas de autocarro, bicicleta e elétrico, velocidades, catenárias), onde o OpenStreetMap está errado ou para testar uma alteração. As ferramentas de linhas e a simulação rodoviária usam a sua organização.",
      "**Regiões**: desenhe ou importe zonas e indique o que sabe sobre elas (população, empregos, valor do solo), que tem prioridade sobre os dados abertos. Abaixo, **População** importa WorldPop ou GHSL, ou os seus próprios ficheiros, e escolhe a camada que o projeto usa.",
      "As **Zonas de procura** são as zonas do modelo de procura. Abaixo, **A pé até uma paragem** mede a cobertura a pé e o espaçamento das paragens, e **Acesso a oportunidades** o que as pessoas conseguem alcançar. O mapa de ruído é uma camada: ative-o no botão de camadas.",
    ],
  },
  {
    id: "tables",
    title: "Tabelas",
    body: [
      "A aba **Tabelas** abre com o resumo da rede, as quantidades de infraestrutura, e o serviço e a frota. Depois vêm as **tabelas de custos** (custos de construção e de operação anuais, baixo, médio e alto), as **tabelas de benefícios** (passageiros, PIB, valor da terra, arrecadação de impostos e acesso a empregos e serviços), o **modelo de procura**, a **receita tarifária** e a **avaliação**, que pesa custos e benefícios ano a ano, com testes de sensibilidade e uma análise multicritério.",
      "Os números são estimativas fundamentadas para dar perspectiva ao projeto, não um orçamento nem uma previsão. Cada valor por trás deles pode ser alterado para o projeto, com a fonte mostrada ao lado.",
    ],
  },
  {
    id: "preferences",
    title: "Preferências",
    body: [
      "A aba **Preferências** reúne o que vale para o projeto inteiro: sua descrição e área, a moeda, o tempo de percurso no trânsito, as regras de projeto por modo, os veículos (os veículos do catálogo que o projeto usa, seus próprios veículos e a frota), o calendário e os anos, os valores do modelo de procura e os plugins que o projeto usa. As alterações ali valem onde quer que o valor seja usado; **Usar o valor da biblioteca** restaura um valor.",
      "**Área do projeto** e **Dados do mapa** (se o OpenStreetMap e as alturas do terreno são descarregados ou lidos em direto) estão no topo do separador.",
    ],
  },
  {
    id: "checks",
    title: "Verificações e comentários",
    body: [
      "O separador **Verificações** da consola de mensagens, no fundo do ecrã, lista as verificações de cada modo, primeiro os erros, com as linhas, vias e garagens a que dizem respeito. Escolha uma para ir até ela.",
      "Comentadores, Editores e Proprietários podem deixar comentários no mapa e nos desenhos. O separador **Comentários** da consola de mensagens lista-os.",
    ],
  },
  {
    id: "agents",
    title: "Agentes de IA",
    body: [
      "Conecte o Claude ou outro aplicativo que fale o Model Context Protocol (MCP) em **Agentes conectados** no seu menu, e peça que ele monte cenários de paradas e linhas, confira-os com a regra de caminhada, melhore-os e compare-os. O agente usa a sua própria conta de IA; o MobSimLab nunca executa nem paga um modelo de IA. Você pode ver o que um agente fez e desconectá-lo a qualquer momento.",
    ],
  },
  {
    id: "more",
    title: "Mais ajuda",
    body: [
      "A documentação completa, com cada valor e cada método, tem link em **Sobre o MobSimLab** no seu menu. Se algo não funcionar como descrito, **Relatar um problema** também está lá.",
    ],
  },
];

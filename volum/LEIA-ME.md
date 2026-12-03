# VOLUM Connect — atualização (login, pacientes, alertas, configurações, segurança, IoT, repositórios)

Descompacte **por cima** da pasta do projeto (`VOLUM-Connect/volum`). Só há arquivos novos ou alterados.

## 1. Antes de rodar

1. **Apague** estes dois arquivos antigos (foram substituídos):
   - `src/screens/PatientesScreen.tsx`  (agora é `PatientsScreen.tsx`)
   - `src/mock/data.js`  (o `data.ts` é o que vale)
2. Instale a nova dependência (cliente MQTT):
   ```bash
   npm install
   npx expo install --fix
   npm run web
   ```
3. Entre com uma das contas de demonstração (só funcionam sem `EXPO_PUBLIC_API_URL`):

| Perfil que pode escolher | Matrícula | Senha |
|---|---|---|
| Médico | MED-20417 | Volum@Med2026 |
| Enfermeiro Chefe ou Técnico | ENF-10233 | Volum@Enf2026 |
| Técnico | TEC-30871 | Volum@Tec2026 |
| Administrador | ADM-00001 | Volum@Adm2026 |

## 2. Permissões (src/security/rbac.ts)

| Ação | Médico | Enf. Chefe | Técnico | Admin |
|---|:-:|:-:|:-:|:-:|
| Alterar tempo de descida / liberar bolsa / excluir bolsa | ✔ | ✔ | – | – |
| Repor ou adicionar bolsa | ✔ | ✔ | ✔ | – |
| Iniciar / pausar infusão | ✔ | ✔ | ✔ | – |
| Prescrever infusão | ✔ | – | – | – |
| Cadastrar paciente | ✔ | ✔ | ✔ | – |
| Reconhecer alertas | ✔ | ✔ | ✔ | – |
| Limiares de alerta | ✔ | ✔ | – | ✔ |
| Calibração (gotas/ml) | – | ✔ | – | ✔ |
| Broker, modo simulação/hardware, dados da unidade | – | – | – | ✔ |
| Ver trilha de auditoria | ✔ | ✔ | – | ✔ |

## 3. Ligando o Arduino (Modo Hardware)

Configurações → Modo **Hardware real** → URL `wss://seu-broker:8084/mqtt` → Salvar.
Tópicos (src/services/iot/arduinoProtocol.ts):

- `volum/devices/VOLUM-001/telemetry` (Arduino → App), a cada ~1 s:
  ```json
  {"v":1,"deviceId":"VOLUM-001","ts":1764000000000,
   "slots":[{"slot":0,"levelPercent":78.4,"weightG":784},{"slot":1,"levelPercent":100,"weightG":100}],
   "activeSlot":0,"flowMlH":42,"valve":"open","rssiDbm":-58,"temperatureC":24.1,"batteryPercent":91}
  ```
- `volum/devices/VOLUM-001/command` (App → Arduino): `{"v":1,"id":"cmd_…","ts":"ISO","by":"userId","deviceId":"VOLUM-001","type":"SET_DURATION","slot":0,"minutes":180}`
  Tipos: `START_INFUSION`, `PAUSE_INFUSION`, `SET_DURATION`, `ACTIVATE_SLOT`, `TARE_CALIBRATE`, `SET_ALERT_THRESHOLD`, `SET_DROP_FACTOR`.
- `volum/devices/VOLUM-001/ack` (Arduino → App), **obrigatório** para cada comando, em até 5 s:
  `{"v":1,"id":"<id do comando>","deviceId":"VOLUM-001","status":"ok","ts":1764000000000}` (`status`: `ok` | `rejected` | `error`)
- `volum/devices/VOLUM-001/status` (retido): `{"online":true}`. Configure o **Last Will** do Arduino neste tópico com `{"online":false}`.
  Sem telemetria por 15 s o app também marca o dispositivo como offline (heartbeat).

Payloads malformados, fora de faixa (nível fora de 0–100 %, vazão > 1200 ml/h, etc.) ou com `deviceId` diferente do tópico são **descartados**.

## 4. Ligando o banco de dados

Tudo passa por `src/repositories/` (`findAll`, `findById`, `create`, `update`, `delete`, `subscribe`).
Crie implementações que usem `src/services/api/httpClient.ts` (ou o SDK do Supabase/Prisma/Firebase) e troque as linhas `new Local…` em `src/repositories/index.ts`. Nenhuma tela muda.
Modelo relacional sugerido: `src/types/domain.ts` (chaves `deviceId`, `patientId`, `userId`).
Para o login real, defina `EXPO_PUBLIC_API_URL` (veja `.env.example`) e implemente `POST /auth/login | /auth/refresh | /auth/logout`.

## 5. O que ainda é de demonstração (leia antes de ir para produção)

- O login local assina o JWT dentro do app. Em produção **assinatura e verificação de senha (argon2/bcrypt) têm que ficar no servidor**.
- Tokens ficam só em memória (recarregar a página pede novo login).
- Pacientes, alertas, bolsas e a **trilha de auditoria** ficam em memória até o banco ser ligado (a trilha já é encadeada por hash e só aceita inserção; no banco real, revogue UPDATE/DELETE).
- Configure ACL no broker MQTT (a central só publica em `…/command`; cada Arduino só publica nos próprios tópicos) e use TLS.

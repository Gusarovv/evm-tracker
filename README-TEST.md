<h1><p align="center">🧪 EVM Transaction Tracker - Testing Guide</p></h1>

<div align="center">

Практичный гайд проверки работоспособности сервиса на локальной среде с помощью Docker и Anvil

</div>

## 📋 Предварительно

> ⚠️ В `docker-compose` включен сервис `anvil-miner` - он вызывает `evm_mine` автоматически каждые 15 секунд. Finality по confirmations достигается без ручного майнинга.

## 🔨 Транзакции для теста

### ✅ Успешная транзакция

```bash
docker compose exec anvil cast send \
  --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  0x70997970C51812dc3A010C7d01b50e0d17dc79C8 \
  --value 0.001ether
```

> Интересует `transactionHash` из вывода

### ❌ Reverted транзакция

**Как это работает:**

- `anvil_setCode` записывает по адресу байткод `0x60006000fd`
- Последний opcode `fd` - это `REVERT`
- Любой вызов такого адреса завершится ошибкой выполнения (`status=0`)

**Важно:**

- Ответ `null` на `anvil_setCode` для Anvil нормален
- `cast send` может упасть с `Failed to estimate gas ... execution reverted`. Это не баг сценария, это отказ на этапе `estimateGas`
- Для теста нужно отправить транзакцию принудительно с `--gas-limit`

```bash
docker compose exec -T anvil cast rpc \
  --rpc-url http://127.0.0.1:8545 \
  anvil_setCode \
  0x1000000000000000000000000000000000000001 \
  0x60006000fd

docker compose exec -T anvil cast send \
  --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  0x1000000000000000000000000000000000000001 \
  --value 0.001ether \
  --gas-limit 100000
```

> Также интересует `transactionHash`

**Проверка что транзакция действительно reverted:**

```bash
docker compose exec -T anvil cast receipt <TX_HASH> --rpc-url http://127.0.0.1:8545
```

> Ожидаемо в выводе: `status 0`

## 🧪 Базовые проверки

### 1. Валидация

`POST /track`:

|  #  | Сценарий                    | Ожидаемый код |
| :-: | --------------------------- | :-----------: |
|  1  | Валидный `txHash + network` |     `201`     |
|  2  | Повтор того же запроса      |     `200`     |
|  3  | Невалидный `txHash`         |     `400`     |
|  4  | Невалидный `network`        |     `400`     |
|  5  | Лишние поля в body          |     `400`     |

### 2. Happy path

1. Нужен успешный `txHash`
2. `POST /track`
3. Периодически `GET /v1/transactions/{network}/{txHash}`
4. Ожидаемые статусы: `PENDING -> CONFIRMED -> FINALIZED_SUCCESS`

<details>
<summary>🔧 Ручной майнинг (если <code>anvil-miner</code> отключен)</summary>

```bash
docker compose exec anvil cast rpc --rpc-url http://127.0.0.1:8545 evm_mine
docker compose exec anvil cast rpc --rpc-url http://127.0.0.1:8545 evm_mine
```

</details>

### 3. Reverted path

1. Нужен reverted `txHash`
2. `POST /track`
3. Проверить `GET`
4. Ожидаемо: `FINALIZED_REVERTED`

### 4. RPC недоступен

```bash
docker compose stop anvil
```

Подождать 30-60 сек, потом:

```bash
docker compose logs backend --tail=200
```

**Ожидаемо:**

1. Сервис жив
2. В логах есть RPC-ошибки
3. Проверки не прекращаются навсегда (идет retry)

Вернуть ноду:

```bash
docker compose start anvil
```

### 5. Не найдена слишком долго

Через Swagger отправить:

```json
{
  "txHash": "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  "network": "ethereum"
}
```

> Ожидаемо: через `maxPendingAgeMs` статус станет `FINALIZED_NOT_FOUND`

## 🔎 Полезные SQL-проверки

**Проверка дублей по `(network, tx_hash)`:**

```bash
docker compose exec postgres psql -U postgres -d evm_tracker -c "
SELECT network, tx_hash, count(*) AS cnt
FROM transactions
GROUP BY network, tx_hash
HAVING count(*) > 1;
"
```

**Проверка outbox:**

```bash
docker compose exec postgres psql -U postgres -d evm_tracker -c "
SELECT id, type, transaction_id, run_at, processed_at
FROM outbox_jobs
ORDER BY created_at DESC
LIMIT 30;
"
```

## 🔄 Сброс и повторный прогон

**Полный сброс данных:**

```bash
docker compose down -v
docker compose up -d --build
```

**Обычная остановка:**

```bash
docker compose down
```

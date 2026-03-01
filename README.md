<h1><p align="center">🔗 EVM Transaction Tracker</p></h1>

<div align="center">

Сервис отслеживания EVM-транзакций. Принимает `txHash + network`, мониторит состояние через RPC до terminal-статуса.

> 📝 [Тестирование (README-TEST)](./README-TEST.md)

</div>

## 💻 Stack

<div align="center">

![NestJS](https://img.shields.io/badge/nestjs-%23E0234E.svg?style=for-the-badge&logo=nestjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)
![Prisma](https://img.shields.io/badge/prisma-%232D3748.svg?style=for-the-badge&logo=prisma&logoColor=white)
![Postgres](https://img.shields.io/badge/postgresql-%23316192.svg?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/redis-%23DD0031.svg?style=for-the-badge&logo=redis&logoColor=white)
![Bull](https://img.shields.io/badge/bull-%23E34F26.svg?style=for-the-badge&logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/docker-%230db7ed.svg?style=for-the-badge&logo=docker&logoColor=white)
![Swagger](https://img.shields.io/badge/swagger-%2385EA2D.svg?style=for-the-badge&logo=swagger&logoColor=black)
![Ethers.js](https://img.shields.io/badge/ethers.js-%232535a0.svg?style=for-the-badge&logo=ethereum&logoColor=white)
![Biome](https://img.shields.io/badge/biome-%2360a5fa.svg?style=for-the-badge&logo=biome&logoColor=white)

</div>

## ✍️ Description

### 🧾 Что реализовано

- **Idempotent API** - `POST /v1/transactions/track` + `GET /v1/transactions/:network/:txHash`
- **State machine** - `PENDING -> CONFIRMED -> FINALIZED_*`
- **Canonical check** - проверка blockHash, обработка reorg
- **Retry/backoff** - экспоненциальный backoff + jitter на RPC-ошибках
- **Transactional outbox** - атомарность `обновление БД + планирование следующего тика`
- **Optimistic locking** - `updateMany WHERE id + updatedAt` для защиты от stale-read
- **RPC concurrency** - per-network Semaphore + FetchRequest timeout
- **Swagger** - полная документация API на `/docs`
- **Healthcheck** - `GET /health` с реальной проверкой подключения к БД

## 📘 Архитектура

### 🧩 Модули

| Модуль           | Описание                                                   |
| ---------------- | ---------------------------------------------------------- |
| **transactions** | API-контроллеры, CRUD-логика, атомарные обновления статуса |
| **rpc**          | RPC-провайдеры per-network, timeout, concurrency limiter   |
| **queue**        | `tx-check` processor, `outbox.publish`, `outbox.cleanup`   |
| **prisma**       | Модели `transactions` и `outbox_jobs`, миграции, индексы   |
| **health**       | Healthcheck endpoint с проверкой соединения PostgreSQL     |

### 🔄 Поток обработки

1. Клиент вызывает `POST /v1/transactions/track`.
2. Сервис создает запись `transactions` (или возвращает существующую).
3. В той же DB-транзакции создается запись в `outbox_jobs` с `runAt`.
4. `outbox.publish` забирает готовые outbox-записи (`FOR UPDATE SKIP LOCKED`), публикует Bull job `tx-check` с `jobId = outbox.id`.
5. `tx-check` делает RPC-проверку, пересчитывает статус и атомарно:
   - обновляет `transactions`,
   - планирует следующий тик через новую `outbox_jobs` (если статус не terminal).

## 📊 Модель статусов

| Статус                | Смысл                                        | Terminal |
| --------------------- | -------------------------------------------- | :------: |
| `PENDING`             | Receipt не найден                            |    ❌    |
| `CONFIRMED`           | Receipt найден, блок canonical, не finalized |    ❌    |
| `FINALIZED_SUCCESS`   | Блок finalized, `receipt.status = 1`         |    ✅    |
| `FINALIZED_REVERTED`  | Блок finalized, `receipt.status = 0`         |    ✅    |
| `FINALIZED_NOT_FOUND` | Receipt не найден дольше `maxPendingAgeMs`   |    ✅    |

### 🔀 Ключевые переходы

- `PENDING -> CONFIRMED` - receipt найден и canonical
- `CONFIRMED -> FINALIZED_SUCCESS|FINALIZED_REVERTED` - блок стал finalized
- `CONFIRMED -> PENDING` - reorg (receipt пропал или blockHash mismatch)
- `PENDING -> FINALIZED_NOT_FOUND` - exceeded `maxPendingAgeMs`

## 🛡️ Идемпотентность и защита от гонок

- На уровне БД:
  - `@@unique([network, txHash])` в `transactions`.
- На уровне API `/track`:
  - быстрый путь `findUnique` для повторных запросов;
  - `create + catch P2002` как fallback для реальной гонки двух первых запросов.
- На уровне `tx-check`:
  - оптимистичная блокировка через `updateMany WHERE id + updatedAt`;
  - если запись уже обновлена другим воркером, stale-update пропускается.
- На уровне outbox -> Bull:
  - `jobId = outbox.id`;
  - дубликаты публикации не нарушают консистентность.

## 🔌 API

### `POST /v1/transactions/track`

Идемпотентная постановка в мониторинг.

|  Код  | Описание                               |
| :---: | -------------------------------------- |
| `201` | Запись создана                         |
| `200` | Запись уже существовала                |
| `400` | Невалидные входные данные              |
| `503` | Критическая деградация (БД недоступна) |

```json
{
  "txHash": "0xabc123def456789012345678901234567890123456789012345678901234abcd",
  "network": "ethereum"
}
```

### `GET /v1/transactions/:network/:txHash`

Получение текущего состояния транзакции.

|  Код  | Описание                  |
| :---: | ------------------------- |
| `200` | Запись найдена            |
| `400` | Невалидные path-параметры |
| `404` | Запись не найдена         |

> 📝 Swagger доступен на `/docs` при `SWAGGER_ENABLED=true`

## ⚙️ Конфигурация

### ENV

| Переменная        | Назначение              | По умолчанию  |
| ----------------- | ----------------------- | ------------- |
| `PORT`            | Порт API                | `3000`        |
| `NODE_ENV`        | Окружение               | `development` |
| `LOG_LEVEL`       | Уровень логирования     | `log`         |
| `SWAGGER_ENABLED` | Swagger UI              | `true`        |
| `DATABASE_URL`    | PostgreSQL DSN          | -             |
| `REDIS_HOST`      | Redis host              | `localhost`   |
| `REDIS_PORT`      | Redis port              | `6379`        |
| `REDIS_PASSWORD`  | Redis password          | -             |
| `NETWORKS_CONFIG` | JSON-конфигурация сетей | -             |

### NETWORKS_CONFIG (пример)

> Если запускать именно в production-режиме. Для локального тестирования с Anvil можно не указывать, так как `RpcService` поддерживает дефолт для `anvil` сети.

```json
{
  "ethereum": {
    "chainId": 1,
    "rpcUrl": "https://mainnet.infura.io/v3/YOUR_API_KEY",
    "finalityStrategy": "rpcTag",
    "finalityTag": "finalized",
    "polling": {
      "pendingInitialMs": 15000,
      "pendingMaxMs": 300000,
      "confirmedMs": 15000,
      "rpcErrorInitialMs": 5000,
      "rpcErrorMaxMs": 600000,
      "maxPendingAgeMs": 86400000
    }
  }
}
```

> Поддерживаются только сети, присутствующие в `NETWORKS_CONFIG`

## 💻 Quick Start

> 🔖 **ENV**: настроить переменные окружения в `.env.docker` перед запуском (можно скопировать с .env.docker.example)

### 1) Поднять стенд

```bash
docker compose up -d --build
```

### 2) Проверить

| Ресурс    | URL                            |
| --------- | ------------------------------ |
| API       | `http://localhost:3000`        |
| Swagger   | `http://localhost:3000/docs`   |
| Health    | `http://localhost:3000/health` |
| Anvil RPC | `http://localhost:8545`        |

### 3) Остановить

```bash
docker compose down
```

> Полный сброс данных: `docker compose down -v`

## 🔍 Наблюдаемость и устойчивость

- 🏥 Healthcheck `GET /health` с реальной проверкой БД
- 🛡️ Глобальный `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`)
- 🚨 Фильтр Prisma connection errors -> `503`
- 🏷️ Классификация RPC-ошибок: `TRANSIENT` / `PERMANENT`
- 📈 Backoff + jitter для `PENDING` и RPC-ошибок
- 🧹 `outbox.cleanup` для контроля роста таблицы outbox

## ⚠️ Ограничения MVP

- Нет отдельной системы метрик (Prometheus / OpenTelemetry)
- Нет встроенного rate limiting (`@nestjs/throttler`)
- Нет DLQ / авто-репроцессинга failed Bull jobs с бизнес-политикой

> Расширяется без изменения базовой архитектуры

## 📄 Credits

Made by [Gusarovv](https://github.com/gusarovv) with ❤️

Please give a ⭐️ if this project helped you!

-- CreateTable
CREATE TABLE "handbook_corpora" (
    "id" UUID NOT NULL,
    "chunk_count" INTEGER NOT NULL,
    "embedding_model" VARCHAR(100) NOT NULL,
    "dimensions" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "imported_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handbook_corpora_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handbook_chunks" (
    "id" UUID NOT NULL,
    "corpus_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "chapter" VARCHAR(200) NOT NULL,
    "section_en" VARCHAR(300) NOT NULL,
    "section_zh" VARCHAR(300) NOT NULL,
    "content_en" TEXT NOT NULL,
    "content_zh" TEXT NOT NULL,
    "embedding_en" BYTEA NOT NULL,
    "embedding_zh" BYTEA NOT NULL,
    "zh_thin" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "handbook_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "handbook_corpora_is_active_idx" ON "handbook_corpora"("is_active");

-- CreateIndex
CREATE INDEX "handbook_chunks_corpus_id_idx" ON "handbook_chunks"("corpus_id");

-- CreateIndex
CREATE UNIQUE INDEX "handbook_chunks_corpus_id_position_key" ON "handbook_chunks"("corpus_id", "position");

-- AddForeignKey
ALTER TABLE "handbook_chunks" ADD CONSTRAINT "handbook_chunks_corpus_id_fkey" FOREIGN KEY ("corpus_id") REFERENCES "handbook_corpora"("id") ON DELETE CASCADE ON UPDATE CASCADE;


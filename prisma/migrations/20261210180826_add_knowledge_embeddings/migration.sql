-- CreateExtension
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable
CREATE TABLE "knowledge_embeddings" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "opportunityId" TEXT,
    "companyId" TEXT,
    "content" TEXT NOT NULL,
    "embedding" vector(1536) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_embeddings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_embeddings_kind_sourceId_idx" ON "knowledge_embeddings"("kind", "sourceId");

-- CreateIndex
CREATE INDEX "knowledge_embeddings_opportunityId_idx" ON "knowledge_embeddings"("opportunityId");

-- HNSW cosine index for semantic search
CREATE INDEX IF NOT EXISTS "knowledge_embeddings_embedding_hnsw" ON "knowledge_embeddings" USING hnsw ("embedding" vector_cosine_ops);

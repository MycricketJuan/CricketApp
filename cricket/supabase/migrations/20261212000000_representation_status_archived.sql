-- ============================================================
-- Cricket / ZEREZ — Representaciones: status 'archived' + upsert de menús
-- Migración: 20261212000000_representation_status_archived.sql
--
-- El botón de reinicio archivaba la representación con status='done', el
-- mismo valor que ahora pasa a significar "ciclo de Crea completo, lista
-- para Pruebas". Se libera 'done' para ese significado y se agrega
-- 'archived' como el único valor que excluye a una representación de
-- "la activa" (ver findRepresentation). También se agrega un UNIQUE en
-- representation_menus para poder hacer upsert por clave al proponer y
-- confirmar los menús.
-- ============================================================

ALTER TABLE representations DROP CONSTRAINT representations_status_check;
ALTER TABLE representations ADD CONSTRAINT representations_status_check
  CHECK (status IN ('draft', 'ready_review', 'menus', 'done', 'archived'));

-- Las únicas filas con status='done' hasta ahora son archivados del botón de
-- reinicio (la función "Crea completo" no existía todavía): se migran a su
-- nuevo nombre.
UPDATE representations SET status = 'archived' WHERE status = 'done';

ALTER TABLE representation_menus
  ADD CONSTRAINT representation_menus_rep_key_unique UNIQUE (representation_id, menu_key);

BEGIN;
SET LOCAL search_path TO cashmere, pg_catalog;
INSERT INTO company(id,code,name) VALUES (1,'A','演示企业'),(2,'B','隔离企业');
INSERT INTO scope(id,company_id,dataset,round_no,active) VALUES (1,1,'demo',1,true),(2,2,'demo',1,true),(3,1,'live',0,true);
INSERT INTO site(id,scope_id,code,name) VALUES (1,1,'S1','收购站'),(2,2,'S1','乙站');
INSERT INTO actor(id,scope_id,channel,subject_key,enabled) VALUES (1,1,'staff','A1',true),(2,1,'staff','A2',true),(3,1,'buyer','U1',true);
INSERT INTO lot(id,scope_id,site_id,code,kind,occurred_at,unit,qty,remaining,release_state,quality) VALUES
(1,1,1,'GZ-01','shear',now(),'kg',6,6,'released','pass'),
(2,1,1,'SG-01','purchase',now(),'kg',6,6,'released','pass'),
(3,1,1,'C-09','finished',now(),'pc',2,2,'released','pass');
INSERT INTO receipt(id,scope_id,doc_no,site_id,operator_id,received_at,state) VALUES (1,1,'D1',1,1,now(),'confirmed');
INSERT INTO receipt_line(id,scope_id,receipt_id,line_no,source_id,purchase_id,gross,tare) VALUES(1,1,1,1,1,2,6.5,0.5);
INSERT INTO process(id,scope_id,code,site_id,step,operator_id,occurred_at,measure,loss_kg,state) VALUES(1,1,'M01',1,'并批',1,now(),'mass',0,'submitted');
INSERT INTO process_line(id,scope_id,process_id,lot_id,direction,amount) VALUES(1,1,1,2,'input',4);
INSERT INTO item(id,scope_id,lot_id,code,sku,description) VALUES (1,1,3,'G-0286','A-M','样衣'),(2,1,3,'G-0287','A-L','同批样衣');
INSERT INTO item_code(id,scope_id,item_id,token_hash,short_hash,state) VALUES(1,1,1,'h1','x1','active');
INSERT INTO review(id,scope_id,target_kind,target_id,target_version,step_count,submitted_by,state) VALUES(1,1,'receipt',1,1,2,1,'open');
INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(1,1,1,1,2,1,'approve','初审');
INSERT INTO publication(id,scope_id,lot_id,revision,state,public_data,manifest_key,published_at) VALUES (1,1,3,1,'published','{}','v1',now());
INSERT INTO sale_item(id,scope_id,channel,order_no,line_no,item_id,buyer_id,sold_at,state) VALUES(1,1,'shop','O1','1',1,3,now(),'sold');
INSERT INTO visit(id,scope_id,event_key,item_id,session_digest,entry,observed_at) VALUES(1,1,'v1',1,'anon','wx',now()),(2,1,'v2',2,'anon','h5',now()),(3,1,'v3',1,'anon2','h5',now());
INSERT INTO first_scan(id,scope_id,sale_id,visit_id,item_id) VALUES (1,1,1,1,1);
INSERT INTO feedback(id,scope_id,sale_id,stage,author_id,answers,case_state) VALUES (1,1,1,'first',3,'{}','pending');
INSERT INTO voucher(id,scope_id,sale_id,code,state) VALUES(1,1,1,'MOCK1','issued');
INSERT INTO outbox(id,scope_id,event_key,kind,payload,occurred_at,state,attempts,next_at) VALUES(1,1,'sale/1','sale','{}',now(),'pending',0,now());
INSERT INTO board_snapshot(id,scope_id,seq,numbers,heat,numbers_at,heat_at) VALUES(1,1,4,'{}','{}',now(),now());


INSERT INTO actor(id,scope_id,channel,subject_key,enabled) VALUES (4,1,'staff','A4',true);
INSERT INTO stock_entry(id,scope_id,lot_id,delta,reason,source_key,recorded_by) VALUES(10,1,1,6,'initial','in',1);
INSERT INTO review(id,scope_id,target_kind,target_id,target_version,step_count,submitted_by,state) VALUES(50,1,'receipt',2,1,2,1,'open'),(51,1,'receipt',3,1,1,1,'open');
INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(50,1,51,1,2,1,'approve','initial');
-- CASE 1 跨件补码
DO $$ BEGIN
  INSERT INTO item_code(id,scope_id,item_id,token_hash,short_hash,state,replaces_id) VALUES(51,1,2,'ht','xt','active',1);
  RAISE EXCEPTION '未拦截 跨件补码';
EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
END $$;
-- CASE 2 码指向自身
DO $$ BEGIN
  UPDATE item_code SET replaces_id=id WHERE id=1;
  RAISE EXCEPTION '未拦截 码指向自身';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 3 空令牌摘要
DO $$ BEGIN
  UPDATE item_code SET token_hash=' ' WHERE id=1;
  RAISE EXCEPTION '未拦截 空令牌摘要';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 4 跨批冲销
DO $$ BEGIN
  INSERT INTO stock_entry(id,scope_id,lot_id,delta,reason,source_key,reversal_of,recorded_by) VALUES(11,1,2,-6,'reverse','rev',10,1);
  RAISE EXCEPTION '未拦截 跨批冲销';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 5 同批数量不对等
DO $$ BEGIN
  INSERT INTO stock_entry(id,scope_id,lot_id,delta,reason,source_key,reversal_of,recorded_by) VALUES(11,1,1,-5,'reverse','rev',10,1);
  RAISE EXCEPTION '未拦截 同批数量不对等';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 6 改写库存流水
DO $$ BEGIN
  UPDATE stock_entry SET delta=5 WHERE id=10;
  RAISE EXCEPTION '未拦截 改写库存流水';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 7 跳过初审
DO $$ BEGIN
  INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(51,1,50,1,2,2,'approve','skip');
  RAISE EXCEPTION '未拦截 跳过初审';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 8 单级越级加签
DO $$ BEGIN
  INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(51,1,51,1,4,2,'approve','extra');
  RAISE EXCEPTION '未拦截 单级越级加签';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 9 删除审批记录
DO $$ BEGIN
  DELETE FROM decision WHERE id=1;
  RAISE EXCEPTION '未拦截 删除审批记录';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 10 将成衣改为公斤
DO $$ BEGIN
  UPDATE lot SET unit='kg' WHERE id=3;
  RAISE EXCEPTION '未拦截 将成衣改为公斤';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 11 抓绒按件计
DO $$ BEGIN
  UPDATE lot SET unit='pc' WHERE id=1;
  RAISE EXCEPTION '未拦截 抓绒按件计';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 12 空白公开出处
DO $$ BEGIN
  INSERT INTO evidence(id,scope_id,kind,issuer,source_url,checked_at,visibility,summary,submitted_by) VALUES(9,1,'public','X',' ',now(),'internal','X',1);
  RAISE EXCEPTION '未拦截 空白公开出处';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 13 看板热区误传数组
DO $$ BEGIN
  UPDATE board_snapshot SET heat='[]';
  RAISE EXCEPTION '未拦截 看板热区误传数组';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 14 事件内容为 JSON null
DO $$ BEGIN
  UPDATE outbox SET payload='null';
  RAISE EXCEPTION '未拦截 事件内容为 JSON null';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 15 空事件键
DO $$ BEGIN
  UPDATE visit SET event_key=' ' WHERE id=1;
  RAISE EXCEPTION '未拦截 空事件键';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- CASE 16 回访版本为零
DO $$ BEGIN
  INSERT INTO feedback_revision(id,scope_id,feedback_id,revision,answers,editor_id) VALUES(8,1,1,0,'{}',3);
  RAISE EXCEPTION '未拦截 回访版本为零';
EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
END $$;
-- VALID
INSERT INTO stock_entry(id,scope_id,lot_id,delta,reason,source_key,reversal_of,recorded_by) VALUES(11,1,1,-6,'reverse','rev',10,1);
UPDATE item_code SET state='replaced' WHERE id=1;
INSERT INTO item_code(id,scope_id,item_id,token_hash,short_hash,state,replaces_id) VALUES(51,1,1,'ht','xt','active',1);
INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(51,1,1,1,4,2,'approve','ok');
ROLLBACK;

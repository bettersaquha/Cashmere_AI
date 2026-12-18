-- 仅在执行完 03 的全新验证库内运行。示例键均显式指定；测试最后回滚。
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

DO $tests$
BEGIN
 IF (SELECT net FROM receipt_line WHERE id=1) IS DISTINCT FROM 6.000 THEN RAISE EXCEPTION '净重错误'; END IF;
 -- 1. 同一企业两个当前演示轮次
 BEGIN
  INSERT INTO scope(id,company_id,dataset,round_no,active) VALUES (4,1,'demo',2,true);
  RAISE EXCEPTION '未拦截：同一企业两个当前演示轮次';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 2. 跨企业引用站点
 BEGIN
  UPDATE lot SET site_id=2 WHERE id=1;
  RAISE EXCEPTION '未拦截：跨企业引用站点';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 -- 3. 跨演示与正式数据关联
 BEGIN
  UPDATE item SET scope_id=3 WHERE id=2;
  RAISE EXCEPTION '未拦截：跨演示与正式数据关联';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 -- 4. 负库存
 BEGIN
  UPDATE lot SET remaining=-1 WHERE id=2;
  RAISE EXCEPTION '未拦截：负库存';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- 5. 皮重大于毛重
 BEGIN
  UPDATE receipt_line SET tare=7 WHERE id=1;
  RAISE EXCEPTION '未拦截：皮重大于毛重';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- 6. 小数件数
 BEGIN
  UPDATE lot SET remaining=1.5 WHERE id=3;
  RAISE EXCEPTION '未拦截：小数件数';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- 7. 同工单同批自环
 BEGIN
  INSERT INTO process_line(id,scope_id,process_id,lot_id,direction,amount) VALUES(2,1,1,2,'output',4);
  RAISE EXCEPTION '未拦截：同工单同批自环';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 8. 一件两个有效码
 BEGIN
  INSERT INTO item_code(id,scope_id,item_id,token_hash,short_hash,state) VALUES(2,1,1,'h2','x2','active');
  RAISE EXCEPTION '未拦截：一件两个有效码';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 9. 提交人自审
 BEGIN
  INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(2,1,1,1,1,2,'approve','自审');
  RAISE EXCEPTION '未拦截：提交人自审';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- 10. 一人两级审核
 BEGIN
  INSERT INTO decision(id,scope_id,review_id,submitted_by,reviewer_id,step,action,reason) VALUES(2,1,1,1,2,2,'approve','加签');
  RAISE EXCEPTION '未拦截：一人两级审核';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 11. 批次重复发布
 BEGIN
  INSERT INTO publication(id,scope_id,lot_id,revision,state,public_data,manifest_key,published_at) VALUES(2,1,3,2,'published','{}','v2',now());
  RAISE EXCEPTION '未拦截：批次重复发布';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 12. 重复在售
 BEGIN
  INSERT INTO sale_item(id,scope_id,channel,order_no,line_no,item_id,buyer_id,sold_at,state) VALUES(2,1,'shop','O2','1',1,3,now(),'sold');
  RAISE EXCEPTION '未拦截：重复在售';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 13. 重复扫码请求
 BEGIN
  UPDATE visit SET event_key='v1' WHERE id=2;
  RAISE EXCEPTION '未拦截：重复扫码请求';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 14. 他件访问绑定首扫
 BEGIN
  UPDATE first_scan SET visit_id=2 WHERE id=1;
  RAISE EXCEPTION '未拦截：他件访问绑定首扫';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 -- 15. 重复首扫
 BEGIN
  INSERT INTO first_scan(id,scope_id,sale_id,visit_id,item_id) VALUES (2,1,1,3,1);
  RAISE EXCEPTION '未拦截：重复首扫';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 16. 重复阶段回访
 BEGIN
  INSERT INTO feedback(id,scope_id,sale_id,stage,author_id,answers,case_state) VALUES (2,1,1,'first',3,'{}','pending');
  RAISE EXCEPTION '未拦截：重复阶段回访';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 17. 同一销售重复发券
 BEGIN
  INSERT INTO voucher(id,scope_id,sale_id,code,state) VALUES(2,1,1,'MOCK2','issued');
  RAISE EXCEPTION '未拦截：同一销售重复发券';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 18. 重复汇总事件
 BEGIN
  INSERT INTO outbox(id,scope_id,event_key,kind,payload,occurred_at,state,attempts,next_at) VALUES(2,1,'sale/1','sale','{}',now(),'pending',0,now());
  RAISE EXCEPTION '未拦截：重复汇总事件';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- 19. 热区水位超前
 BEGIN
  UPDATE board_snapshot SET heat_at=now()+interval '1 second' WHERE id=1;
  RAISE EXCEPTION '未拦截：热区水位超前';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $tests$;
-- 单会话顺序模拟，不能替代双连接并发测试
DO $test$
BEGIN
 UPDATE lot SET remaining=remaining-4 WHERE id=2 AND remaining>=4;
 IF NOT FOUND THEN RAISE EXCEPTION '首笔应成功'; END IF;
 UPDATE lot SET remaining=remaining-4 WHERE id=2 AND remaining>=4;
 IF FOUND OR (SELECT remaining FROM lot WHERE id=2)<>2 THEN RAISE EXCEPTION '超领'; END IF;
END $test$;
SELECT 'pass' AS result, 19 AS rejected_invalid_cases, 2 AS positive_checks;
ROLLBACK;

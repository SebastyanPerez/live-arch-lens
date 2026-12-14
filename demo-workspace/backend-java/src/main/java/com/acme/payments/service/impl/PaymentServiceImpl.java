package com.acme.payments.service.impl;

import com.acme.payments.model.PaymentEntity;
import com.acme.payments.service.PaymentService;

@Service
public class PaymentServiceImpl implements PaymentService {

    @Override
    public String processOrderPayment(String orderId) {
        PaymentEntity entity = new PaymentEntity(orderId, "CAPTURED");
        return entity.getStatus();
    }
}

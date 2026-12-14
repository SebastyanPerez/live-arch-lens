package com.acme.payments.controller;

import com.acme.payments.service.PaymentService;

@RestController
@RequestMapping("/api/payments")
public class PaymentController {

    private final PaymentService paymentService;

    public PaymentController(PaymentService paymentService) {
        this.paymentService = paymentService;
    }

    @PostMapping("/{id}")
    public String capturePayment(String id) {
        return paymentService.processOrderPayment(id);
    }
}

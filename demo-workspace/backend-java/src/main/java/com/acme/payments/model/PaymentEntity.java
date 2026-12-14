package com.acme.payments.model;

@Entity
@Table(name = "payments")
public class PaymentEntity {

    @Id
    private String orderId;
    private String status;

    public PaymentEntity(String orderId, String status) {
        this.orderId = orderId;
        this.status = status;
    }

    public String getStatus() {
        return status;
    }
}

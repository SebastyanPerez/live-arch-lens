import 'package:flutter/material.dart';
import 'package:shop_mobile/services/payment_api_service.dart';

class CheckoutScreen extends StatelessWidget {
  final PaymentApiService apiService;

  const CheckoutScreen({super.key, required this.apiService});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: ElevatedButton(
          onPressed: () => apiService.confirmPayment('ord_991'),
          child: const Text('Pay Now'),
        ),
      ),
    );
  }
}
